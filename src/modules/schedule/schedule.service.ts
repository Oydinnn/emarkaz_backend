import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { BusyDto } from "./dto/schedule.dto";

type Actor = { id: number; role: string };

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const toTime = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

@Injectable()
export class ScheduleService {
  constructor(private prisma: PrismaService) {}

  private isAdmin(a: Actor) {
    return a.role === "ADMIN" || a.role === "SUPERADMIN";
  }

  /** Qidiruv uchun: faol ustozlar va ular dars beradigan kurslar */
  async teachers() {
    const list = await this.prisma.teacher.findMany({
      where: { status: "active" },
      select: {
        id: true, full_name: true,
        groupTeachers: {
          where: { status: "active", group: { status: "active" } },
          select: { group: { select: { courses: { select: { id: true, name: true } } } } },
        },
      },
      orderBy: { full_name: "asc" },
    });
    return {
      success: true,
      data: list.map((t) => ({
        id: t.id, full_name: t.full_name,
        courses: [...new Set(t.groupTeachers.map((g) => g.group.courses.name))],
        course_items: [...new Map(t.groupTeachers.map((g) => [g.group.courses.id, g.group.courses.name])).entries()]
          .map(([id, name]) => ({ id, name })),
      })),
    };
  }

  /** Ustozning haftalik grafigi: guruh darslari + band vaqtlar */
  async week(actor: Actor, teacherIdParam?: number) {
    const teacherId = this.isAdmin(actor) ? teacherIdParam : actor.id;
    if (!teacherId) throw new BadRequestException("Ustozni tanlang");
    const teacher = await this.prisma.teacher.findFirst({
      where: { id: teacherId }, select: { id: true, full_name: true, phone: true },
    });
    if (!teacher) throw new NotFoundException("Ustoz topilmadi");

    const links = await this.prisma.groupTeacher.findMany({
      where: { teacher_id: teacherId, status: "active", group: { status: "active" } },
      select: {
        group: {
          select: {
            id: true, name: true, week_day: true, start_time: true, day_times: true,
            courses: { select: { id: true, name: true, duration_hours: true, billing_type: true } },
            rooms: { select: { name: true } },
            studentGroups: {
              where: { status: "active", students: { status: "active" } },
              select: {
                students: {
                  select: { id: true, full_name: true, phone: true, parent_phone: true, birth_date: true },
                },
              },
            },
          },
        },
      },
    });
    const groups = links.map((l) => l.group);

    // Probniy: hali birorta haqiqiy darsga kelmagan (faqat "P" yoki umuman yo'qlama yo'q)
    const groupIds = groups.map((g) => g.id);
    const real = groupIds.length
      ? await this.prisma.attendance.findMany({
          where: {
            isPresent: true, is_trial: false,
            lesson: { group_id: { in: groupIds }, status: "active" },
          },
          select: { student_id: true, lesson: { select: { group_id: true } } },
        })
      : [];
    const started = new Set(real.map((r) => `${r.student_id}:${r.lesson.group_id}`));
    const trialRows = groupIds.length
      ? await this.prisma.attendance.findMany({
          where: { is_trial: true, lesson: { group_id: { in: groupIds }, status: "active" } },
          select: { student_id: true, lesson: { select: { group_id: true } } },
        })
      : [];
    const hadTrial = new Set(trialRows.map((r) => `${r.student_id}:${r.lesson.group_id}`));

    const lessons: any[] = [];
    for (const g of groups) {
      const times = (g.day_times ?? {}) as Record<string, string>;
      // Diqqat: duration_hours ustunida DAQIQA saqlanadi (masalan 90 = 90 min)
      const duration = g.courses.duration_hours > 0 ? g.courses.duration_hours : 60;
      const now = new Date();
      const students = g.studentGroups.map(({ students: s }) => {
        const key = `${s.id}:${g.id}`;
        return {
          id: s.id, full_name: s.full_name, phone: s.phone, parent_phone: s.parent_phone,
          age: s.birth_date ? Math.floor((now.getTime() - s.birth_date.getTime()) / (365.25 * 864e5)) : null,
          status: started.has(key) ? "active" : hadTrial.has(key) ? "trial" : "new",
        };
      }).sort((a, b) => a.full_name.localeCompare(b.full_name));
      for (const day of g.week_day) {
        const start = times[day] || g.start_time;
        if (!/^\d{1,2}:\d{2}$/.test(start ?? "")) continue;
        const s = toMin(start);
        lessons.push({
          group_id: g.id, group: g.name,
          course_id: g.courses.id, course: g.courses.name, billing_type: g.courses.billing_type,
          room: g.rooms?.name ?? null,
          day, start: toTime(s), end: toTime(s + duration),
          students,
        });
      }
    }

    const busy = await this.prisma.teacherBusy.findMany({
      where: { teacher_id: teacherId },
      select: { id: true, week_day: true, start_time: true, end_time: true, title: true },
      orderBy: [{ week_day: "asc" }, { start_time: "asc" }],
    });

    return {
      success: true,
      data: {
        teacher: { id: teacher.id, full_name: teacher.full_name },
        lessons,
        busy: busy.map((b) => ({ id: b.id, day: b.week_day, start: b.start_time, end: b.end_time, title: b.title })),
      },
    };
  }

  async addBusy(actor: Actor, dto: BusyDto) {
    const admin = this.isAdmin(actor);
    const teacherId = admin ? dto.teacher_id : actor.id;
    if (!teacherId) throw new BadRequestException("Ustozni tanlang");
    if (!admin && dto.teacher_id && dto.teacher_id !== actor.id) {
      throw new ForbiddenException("Faqat o'z grafigingizni o'zgartira olasiz");
    }
    if (toMin(dto.end_time) <= toMin(dto.start_time)) {
      throw new BadRequestException("Tugash vaqti boshlanishdan keyin bo'lsin");
    }
    const teacher = await this.prisma.teacher.findFirst({ where: { id: teacherId }, select: { id: true } });
    if (!teacher) throw new NotFoundException("Ustoz topilmadi");
    const branchId = currentBranchId();
    const title = dto.title.trim();
    if (!title) throw new BadRequestException("Izoh yozing");

    return this.prisma.$raw().$transaction(async (tx) => {
      const created = await tx.teacherBusy.create({
        data: {
          branch_id: branchId, teacher_id: teacherId, week_day: dto.week_day,
          start_time: dto.start_time, end_time: dto.end_time, title,
        },
      });
      await tx.auditLog.create({
        data: {
          branch_id: branchId, actor_id: actor.id, actor_role: actor.role, action: "teacher.busy_add",
          entity: "TeacherBusy", entity_id: created.id, after: created as any,
        },
      });
      return { success: true, message: "Band vaqt qo'shildi", data: created };
    });
  }

  async removeBusy(actor: Actor, id: number) {
    const row = await this.prisma.teacherBusy.findFirst({ where: { id } });
    if (!row) throw new NotFoundException("Topilmadi");
    if (!this.isAdmin(actor) && row.teacher_id !== actor.id) {
      throw new ForbiddenException("Faqat o'z grafigingizni o'zgartira olasiz");
    }
    return this.prisma.$raw().$transaction(async (tx) => {
      await tx.teacherBusy.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          branch_id: row.branch_id, actor_id: actor.id, actor_role: actor.role, action: "teacher.busy_remove",
          entity: "TeacherBusy", entity_id: id, before: row as any,
        },
      });
      return { success: true, message: "Band vaqt o'chirildi" };
    });
  }

  /**
   * Bo'sh vaqt qidirish: berilgan kun va vaqtda darsi ham, band vaqti ham bo'lmagan ustozlar.
   * courseId berilsa — faqat shu kursdan dars beradigan ustozlar.
   */
  async free(day: string, start: string, duration: number, courseId?: number) {
    const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
    if (!DAYS.includes(day)) throw new BadRequestException("Kunni tanlang");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) throw new BadRequestException("Vaqt SS:DD ko'rinishida bo'lsin");
    if (!Number.isInteger(duration) || duration < 15 || duration > 600) {
      throw new BadRequestException("Davomiylik 15–600 daqiqa bo'lsin");
    }
    const from = toMin(start);
    const to = from + duration;

    const teachers = await this.prisma.teacher.findMany({
      where: { status: "active" },
      select: {
        id: true, full_name: true,
        groupTeachers: {
          where: { status: "active", group: { status: "active" } },
          select: {
            group: {
              select: {
                id: true, name: true, week_day: true, start_time: true, day_times: true,
                courses: { select: { id: true, name: true, duration_hours: true } },
              },
            },
          },
        },
        busyTimes: { where: { week_day: day }, select: { start_time: true, end_time: true, title: true } },
      },
      orderBy: { full_name: "asc" },
    });

    const rows = teachers
      .map((t) => {
        const groups = t.groupTeachers.map((g) => g.group);
        const courses = [...new Map(groups.map((g) => [g.courses.id, g.courses.name])).entries()]
          .map(([id, name]) => ({ id, name }));
        const conflicts: { kind: "lesson" | "busy"; title: string; start: string; end: string; group_id?: number }[] = [];
        let dayCount = 0;
        for (const g of groups) {
          if (!g.week_day.includes(day as any)) continue;
          const st = ((g.day_times ?? {}) as Record<string, string>)[day] || g.start_time;
          if (!/^\d{1,2}:\d{2}$/.test(st ?? "")) continue;
          dayCount++;
          const a = toMin(st);
          const b = a + (g.courses.duration_hours > 0 ? g.courses.duration_hours : 60);
          if (a < to && from < b) {
            conflicts.push({ kind: "lesson", title: `${g.name} · ${g.courses.name}`, start: toTime(a), end: toTime(b), group_id: g.id });
          }
        }
        for (const b of t.busyTimes) {
          const a = toMin(b.start_time);
          const e = toMin(b.end_time);
          if (a < to && from < e) conflicts.push({ kind: "busy", title: b.title, start: b.start_time, end: b.end_time });
        }
        return {
          id: t.id, full_name: t.full_name, courses,
          teaches_course: courseId ? courses.some((c) => c.id === courseId) : true,
          lessons_that_day: dayCount,
          free: conflicts.length === 0,
          conflicts,
        };
      })
      .filter((r) => r.teaches_course);

    return {
      success: true,
      data: {
        day, start: toTime(from), end: toTime(to),
        free: rows.filter((r) => r.free),
        busy: rows.filter((r) => !r.free),
      },
    };
  }

}
