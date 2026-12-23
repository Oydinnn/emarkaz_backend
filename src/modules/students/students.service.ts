import { currentUserId } from "src/common/tenant/tenant.context";
// src/modules/students/students.service.ts
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { CreateStudentDto } from "./dto/create.dto";
import * as bcrypt from "bcrypt";
import { Status, StudentStatus } from "@prisma/client";
import { PaginationDto } from "./dto/pagination.dto";
import { EmailService } from "src/common/email/email.service";
import { filterDto } from "./dto/search";
import { UpdateStudentDto } from "./dto/update.dto";
import { StudentContactDto } from "./dto/contact.dto";
import { tashkentDateKey, tashkentNow, timeForDay } from "src/common/utils/lesson-time";
import { CreateHomeworkAnswerDto } from "./dto/createHomeworkAnswer.dto";
import { currentBranchId } from "src/common/tenant/tenant.context";
import {
  assertUsernameFree,
  normalizeUsername,
} from "src/common/utills/username";

// Tug'ilgan sana bo'yicha yosh (Toshkent vaqti bilan)
function ageOf(birth: string | Date): number {
  const b = typeof birth === "string" ? birth.slice(0, 10) : tashkentDateKey(birth);
  const [by, bm, bd] = b.split("-").map(Number);
  const [ty, tm, td] = tashkentDateKey(new Date()).split("-").map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

const CONTACT_FIELDS = [
  "parent_full_name",
  "parent_phone",
  "parent_relation",
  "extra_phone",
  "telegram",
  "parent_telegram",
  "parent2_full_name",
  "parent2_phone",
  "parent2_relation",
  "parent2_telegram",
  "note",
] as const;

const TG_FIELDS = new Set(["telegram", "parent_telegram", "parent2_telegram"]);

// Yuborilmagan maydonga tegilmaydi, null yuborilsa tozalanadi
function contactData(payload: StudentContactDto) {
  const data: Record<string, string | null> = {};
  for (const key of CONTACT_FIELDS) {
    const value = payload[key];
    if (value === undefined) continue;
    data[key] =
      TG_FIELDS.has(key) && value
        ? value.replace(/^(?:https?:\/\/t\.me\/|@)/i, "")
        : value;
  }
  return data;
}

const percentOf = (present: number, total: number) =>
  total ? Math.round((present / total) * 100) : 0;

@Injectable()
export class StudentsService {
  constructor(
    private prisma: PrismaService,
    private emailService: EmailService,
  ) {}

  // 1. getMyGroups
  async getMyGroups(currentUser: { id: number }) {
    const myGroups = await this.prisma.studentGroup.findMany({
      where: {
        student_id: currentUser.id,
        status: Status.active,
      },
      select: {
        groups: {
          select: {
            id: true,
            name: true,
            status: true,
            start_date: true,
            week_day: true,
            start_time: true,
            day_times: true,
            courses: {
              select: {
                name: true,
                duration_hours: true,
              },
            },
            _count: {
              select: {
                groupTeachers: true,
              },
            },
            groupTeachers: {
              select: {
                teacher: {
                  select: {
                    id: true,
                    full_name: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    const formattedGroup = myGroups.map((el) => ({
      groupName: el.groups.name,
      courseName: el.groups.courses.name,
      teacherCount: el.groups._count.groupTeachers,
      startDate: el.groups.start_date,
      groupId: el.groups.id,
      status: el.groups.status,
      weekDay: el.groups.week_day,
      startTime: el.groups.start_time,
      day_times: el.groups.day_times ?? null,
      teachers: el.groups.groupTeachers.map((teacher) => ({
        full_name: teacher.teacher.full_name,
        week_day: el.groups.week_day,
        role: "TEACHER",
        start_time: el.groups.start_time,
        day_times: el.groups.day_times ?? null,
        duration_hours: el.groups.courses.duration_hours,
      })),
    }));

    return {
      success: true,
      data: formattedGroup,
    };
  }

  // 2. getAllStudents
  async getAllStudents(pagination: PaginationDto, search: filterDto) {
    const { page, limit } = pagination;
    const { full_name, phone, status } = search;
    let searchWhere = {};

    if (status) {
      searchWhere["status"] = status;
    } else {
      searchWhere["status"] = "active"; // default
    }

    if (full_name) searchWhere["full_name"] = full_name;
    if (phone) searchWhere["phone"] = phone;

    const students = await this.prisma.student.findMany({
      where: searchWhere,
      select: {
        id: true,
        full_name: true,
        username: true,
        phone: true,
        photo: true,
        address: true,
        birth_date: true,
        created_at: true,
        status: true,
        parent_full_name: true,
        parent_phone: true,
        parent_relation: true,
        parent_telegram: true,
        parent2_full_name: true,
        parent2_phone: true,
        parent2_relation: true,
        parent2_telegram: true,
        extra_phone: true,
        telegram: true,
        note: true,
        archived_at: true,
        archived_reason: true,
        archived_by: true,
        studentGroups: {
          where: { status: Status.active },
          select: {
            groups: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
      skip: (limit ? +limit : 10) * ((page ? +page : 1) - 1),
      take: limit ? +limit : 10,
      orderBy: {
        created_at: "desc",
      },
    });

    const total = await this.prisma.student.count({
      where: searchWhere,
    });

    // Arxiv: kim arxivlagani va (eski yozuvlar uchun) oxirgi guruhdan chiqqan sana
    const archiverIds = [...new Set(students.map((s) => s.archived_by).filter((x): x is number => !!x))];
    const archivers = archiverIds.length
      ? await this.prisma.$raw().user.findMany({
          where: { id: { in: archiverIds } },
          select: { id: true, first_name: true, last_name: true },
        })
      : [];
    const archiverName = new Map(archivers.map((u) => [u.id, `${u.first_name} ${u.last_name}`.trim()]));
    const noDate = students.filter((s) => s.status !== "active" && !s.archived_at).map((s) => s.id);
    const lastLeft = noDate.length
      ? await this.prisma.studentGroup.groupBy({
          by: ["student_id"],
          where: { student_id: { in: noDate }, left_at: { not: null } },
          _max: { left_at: true },
        })
      : [];
    const leftAt = new Map(lastLeft.map((r) => [r.student_id, r._max.left_at]));

    const formattedStudents = students.map((student) => {
      return {
        id: student.id,
        full_name: student.full_name,
        username: student.username,
        photo: student.photo,
        phone: student.phone,
        status: student.status,
        address: student.address,
        birth_date: student.birth_date,
        created_at: student.created_at,
        groups: student.studentGroups.map((group) => group.groups),
        parent_full_name: student.parent_full_name,
        parent_phone: student.parent_phone,
        parent_relation: student.parent_relation,
        extra_phone: student.extra_phone,
        telegram: student.telegram,
        parent_telegram: student.parent_telegram,
        parent2_full_name: student.parent2_full_name,
        parent2_phone: student.parent2_phone,
        parent2_relation: student.parent2_relation,
        parent2_telegram: student.parent2_telegram,
        note: student.note,
        archived_at: student.archived_at ?? leftAt.get(student.id) ?? null,
        archived_at_guess: !student.archived_at && leftAt.has(student.id),
        archived_reason: student.archived_reason,
        archived_by_name: student.archived_by ? archiverName.get(student.archived_by) ?? null : null,
      };
    });

    return {
      success: true,
      data: formattedStudents,
      meta: {
        total,
        page: page ? +page : 1,
        limit: limit ? +limit : 10,
        totalPages: Math.ceil(total / (limit ? +limit : 10)),
      },
    };
  }

  // 3. createStudent
  async createStudent(payload: CreateStudentDto, filename?: string) {
    const { groups } = payload;
    const username = normalizeUsername(payload.username);

    // Ota-ona ma'lumoti ixtiyoriy (18 yoshdan kichiklar uchun ham): formada faqat tavsiya qilinadi
    await this.assertGroupsExist(
      Array.from(new Set((groups ?? []).filter((g) => !isNaN(g) && g > 0))),
    );

    const existStudent = await this.prisma.student.findFirst({
      where: {
        OR: [{ phone: payload.phone }],
      },
    });

    if (existStudent) {
      throw new ConflictException(
        "Student with this phone already exists",
      );
    }

    await assertUsernameFree(this.prisma.$raw(), username);

    const hashPass = await bcrypt.hash(payload.password, 10);

    const student = await this.prisma.student.create({
      data: {
        created_by_user_id: currentUserId(),
        full_name: payload.full_name,
        username,
        photo: filename ?? null,
        phone: payload.phone,
        birth_date: new Date(payload.birth_date),
        password: hashPass,
        address: payload.address,
        ...contactData(payload),
        branch_id: currentBranchId(),
      },
    });

    if (groups && groups.length > 0) {
      const validGroups = groups.filter((id) => !isNaN(id) && id > 0);
      if (validGroups.length > 0) {
        await this.prisma.studentGroup.createMany({
          data: validGroups.map((group_id) => ({
            student_id: student.id,
            group_id,
          })),
        });
      }
    }

    return {
      success: true,
      message: "Student created successfully",
      data: {
        id: student.id,
        full_name: student.full_name,
        username: student.username,
        phone: student.phone,
        groups: groups ?? [],
      },
    };
  }

  // 4. getStudentById
  async getStudentById(id: number) {
    const student = await this.prisma.student.findUnique({
      where: { id, status: StudentStatus.active },
      select: {
        id: true,
        full_name: true,
        username: true,
        phone: true,
        photo: true,
        address: true,
        birth_date: true,
        studentGroups: {
          where: { status: Status.active },
          include: {
            groups: {
              include: {
                courses: true,
                rooms: true,
              },
            },
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }

    return {
      success: true,
      data: student,
    };
  }

  private async assertGroupsExist(groupIds: number[]) {
    if (!groupIds.length) return;
    const found = await this.prisma.group.count({
      where: { id: { in: groupIds } },
    });
    if (found !== groupIds.length) {
      throw new NotFoundException("Guruh topilmadi yoki boshqa filialga tegishli");
    }
  }

  /**
   * Talabaning dars jadvali: haftalik jadval + keyingi 14 kun (bekor qilingan kunlar bilan) + keyingi dars.
   * Faqat faol a'zolik va faol/rejadagi guruhlar. Vaqt: kunlarga qarab (day_times).
   */
  async getMySchedule(studentId: number) {
    const WEEK = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
    const members = await this.prisma.studentGroup.findMany({
      where: { student_id: studentId, status: Status.active, groups: { status: { in: ["active", "planned"] } } },
      select: {
        created_at: true,
        groups: {
          select: {
            id: true, name: true, status: true, start_date: true, start_time: true, day_times: true, week_day: true,
            courses: { select: { name: true, duration_hours: true } },
            rooms: { select: { name: true } },
            groupTeachers: { select: { teacher: { select: { id: true, full_name: true } } } },
          },
        },
      },
    });

    const toMin = (t: string) => {
      const [h, m] = t.split(":").map(Number);
      return h * 60 + m;
    };
    const fmt = (min: number) =>
      `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

    const groups = members.map((m) => {
      const g = m.groups;
      const duration = g.courses?.duration_hours ?? 0;
      return {
        id: g.id,
        name: g.name,
        course: g.courses?.name ?? null,
        room: g.rooms?.name ?? null,
        teachers: g.groupTeachers.map((x) => x.teacher),
        start_date: tashkentDateKey(g.start_date),
        joined: tashkentDateKey(m.created_at),
        duration_minutes: duration,
        days: (g.week_day as string[])
          .slice()
          .sort((a, b) => ((WEEK.indexOf(a) + 6) % 7) - ((WEEK.indexOf(b) + 6) % 7))
          .map((d) => {
            const start = timeForDay(g, d);
            return { day: d, start, end: duration ? fmt(toMin(start) + duration) : null };
          }),
      };
    });

    // Keyingi 14 kun (bugundan)
    const now = tashkentNow();
    const dates: string[] = [];
    for (let i = 0; i < 14; i++) {
      dates.push(new Date(Date.parse(`${now.dateKey}T00:00:00.000Z`) + i * 86400000).toISOString().slice(0, 10));
    }
    const cancels = groups.length
      ? await this.prisma.lessonCancel.findMany({
          where: {
            group_id: { in: groups.map((g) => g.id) },
            date: { gte: new Date(`${dates[0]}T00:00:00.000Z`), lte: new Date(`${dates[13]}T00:00:00.000Z`) },
          },
          select: { group_id: true, date: true, reason: true },
        })
      : [];
    const cancelOf = new Map(cancels.map((c) => [`${c.group_id}:${c.date.toISOString().slice(0, 10)}`, c.reason]));

    const upcoming: any[] = [];
    for (const date of dates) {
      const day = WEEK[new Date(`${date}T00:00:00.000Z`).getUTCDay()];
      for (const g of groups) {
        const slot = g.days.find((d) => d.day === day);
        if (!slot || date < g.start_date || date < g.joined) continue;
        const reason = cancelOf.get(`${g.id}:${date}`);
        const endMin = slot.end ? toMin(slot.end) : toMin(slot.start);
        upcoming.push({
          date, day, start: slot.start, end: slot.end,
          group: { id: g.id, name: g.name }, course: g.course, room: g.room, teachers: g.teachers,
          cancelled: reason !== undefined, cancel_reason: reason ?? null,
          past: date === now.dateKey && endMin <= now.minutes,
        });
      }
    }
    upcoming.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    const next = upcoming.find((l) => !l.cancelled && !l.past) ?? null;

    return { success: true, data: { today: now.dateKey, groups, upcoming, next } };
  }

  // Ko'rish oynasi uchun to'liq profil (faqat admin): ota-ona, guruhlar, davomat
  async getStudentProfile(id: number) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: {
        id: true,
        full_name: true,
        username: true,
        phone: true,
        extra_phone: true,
        telegram: true,
        photo: true,
        address: true,
        birth_date: true,
        status: true,
        created_at: true,
        parent_full_name: true,
        parent_phone: true,
        parent_relation: true,
        parent_telegram: true,
        parent2_full_name: true,
        parent2_phone: true,
        parent2_relation: true,
        parent2_telegram: true,
        note: true,
        studentGroups: {
          where: { status: Status.active },
          select: {
            created_at: true,
            billing_from: true,
            groups: {
              select: {
                id: true,
                name: true,
                status: true,
                start_date: true,
                start_time: true,
                day_times: true,
                week_day: true,
                courses: { select: { name: true, duration_hours: true } },
                rooms: { select: { name: true } },
                groupTeachers: {
                  select: { teacher: { select: { id: true, full_name: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }

    const rows = await this.prisma.attendance.findMany({
      where: { student_id: id },
      select: {
        lesson_id: true,
        isPresent: true,
        lesson: { select: { group_id: true } },
      },
      orderBy: { id: "asc" },
    });

    // Bir darsga bir nechta yozuv bo'lsa, oxirgisi hisobga olinadi
    const byLesson = new Map<number, { group_id: number; isPresent: boolean }>();
    for (const r of rows) {
      byLesson.set(r.lesson_id, {
        group_id: r.lesson.group_id,
        isPresent: r.isPresent,
      });
    }
    const stat = (groupId?: number) => {
      let present = 0;
      let total = 0;
      for (const v of byLesson.values()) {
        if (groupId !== undefined && v.group_id !== groupId) continue;
        total++;
        if (v.isPresent) present++;
      }
      return { present, total, percent: percentOf(present, total) };
    };

    const { studentGroups, ...info } = student;

    // Boshqa guruhdan o'tkazilgan bo'lsa: eski a'zolik left_at = yangi created_at
    const leftRows = await this.prisma.studentGroup.findMany({
      where: { student_id: id, status: Status.inactive, left_at: { not: null } },
      select: { left_at: true, groups: { select: { name: true } } },
    });
    const fromName = (at: Date) =>
      leftRows.find((l) => l.left_at!.getTime() === at.getTime())?.groups.name ?? null;

    return {
      success: true,
      data: {
        ...info,
        age: ageOf(student.birth_date),
        attendance: stat(),
        groups: studentGroups.map((sg) => ({
          id: sg.groups.id,
          name: sg.groups.name,
          status: sg.groups.status,
          start_date: sg.groups.start_date,
          start_time: sg.groups.start_time,
          day_times: sg.groups.day_times ?? null,
          week_day: sg.groups.week_day,
          course: sg.groups.courses?.name ?? null,
          duration_minutes: sg.groups.courses?.duration_hours ?? null,
          room: sg.groups.rooms?.name ?? null,
          teachers: sg.groups.groupTeachers.map((gt) => gt.teacher),
          joined_at: sg.created_at,
          billing_from: sg.billing_from,
          transferred_from: fromName(sg.created_at),
          attendance: stat(sg.groups.id),
        })),
      },
    };
  }

  // 5. updateStudent
  async updateStudent(
    id: number,
    payload: UpdateStudentDto,
    filename?: string,
  ) {
    const { groups } = payload;

    const student = await this.prisma.student.findUnique({
      where: { id },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }

    const updateData: any = {};

    const validGroups = Array.isArray(groups)
      ? Array.from(new Set(groups.filter((gId) => !isNaN(gId) && gId > 0)))
      : null;
    if (validGroups) await this.assertGroupsExist(validGroups);

    if (payload.username) {
      const username = normalizeUsername(payload.username);
      if (username !== student.username) {
        await assertUsernameFree(this.prisma.$raw(), username, {
          kind: "student",
          id,
        });
        updateData.username = username;
      }
    }

    if (payload.full_name) updateData.full_name = payload.full_name;
    if (payload.phone) updateData.phone = payload.phone;
    if (payload.address) updateData.address = payload.address;
    if (payload.status) {
      updateData.status = payload.status;
      // Arxivga tushdi / arxivdan chiqdi: sana va kim (sabab — alohida "archive" amali orqali)
      if (payload.status !== StudentStatus.active && student.status === StudentStatus.active) {
        updateData.archived_at = new Date();
        updateData.archived_by = currentUserId() ?? null;
      } else if (payload.status === StudentStatus.active && student.status !== StudentStatus.active) {
        updateData.archived_at = null;
        updateData.archived_reason = null;
        updateData.archived_by = null;
      }
    }
    if (payload.birth_date)
      updateData.birth_date = new Date(payload.birth_date);
    if (filename) updateData.photo = filename;
    Object.assign(updateData, contactData(payload));

    if (payload.password) {
      updateData.password = await bcrypt.hash(payload.password, 10);
    }

    const { password: _pw, ...updatedStudent } =
      await this.prisma.student.update({
        where: { id },
        data: updateData,
      });

    // Chiqarilgan guruhlar o'chirilmaydi, arxivlanadi (qarzi va tarixi saqlanadi)
    if (validGroups) {
      const now = new Date();
      await this.prisma.$raw().$transaction(async (tx) => {
        await tx.studentGroup.updateMany({
          where: { student_id: id, status: Status.active, group_id: { notIn: validGroups } },
          data: { status: Status.inactive, left_at: now, left_reason: null, update_at: now },
        });
        await tx.studentGroup.updateMany({
          where: { student_id: id, group_id: { in: validGroups }, status: { not: Status.active } },
          data: { status: Status.active, left_at: null, left_reason: null, update_at: now },
        });
        await tx.studentGroup.createMany({
          data: validGroups.map((group_id) => ({ student_id: id, group_id })),
          skipDuplicates: true,
        });
      });
    }

    return {
      success: true,
      message: "Student updated successfully",
      data: updatedStudent,
    };
  }

  async toggleStatus(id: number, status: StudentStatus) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException(`Student topilmadi`);

    return this.prisma.student.update({
      where: { id },
      data: { status },
    });
  }

  /** Arxivga o'tkazish: sabab majburiy */
  async archiveStudent(id: number, reason: string, actor: { id: number; role: string }) {
    const student = await this.prisma.student.findUnique({ where: { id }, select: { id: true, status: true, branch_id: true } });
    if (!student) throw new NotFoundException("Talaba topilmadi");
    const text = (reason ?? "").trim();
    if (text.length < 3) throw new BadRequestException("Arxivga tushish sababini yozing");
    if (text.length > 300) throw new BadRequestException("Sabab ko'pi bilan 300 ta belgi");
    await this.prisma.$raw().$transaction(async (tx) => {
      await tx.student.update({
        where: { id },
        // Allaqachon arxivda bo'lsa — faqat sabab yoziladi, sana o'zgarmaydi
        data: {
          status: StudentStatus.inactive, archived_reason: text, archived_by: actor.id,
          ...(student.status === StudentStatus.active ? { archived_at: new Date() } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          branch_id: student.branch_id, actor_id: actor.id, actor_role: actor.role, action: "student.archive",
          entity: "Student", entity_id: id, before: { status: student.status }, after: { status: "inactive", reason: text },
        },
      });
    });
    return {
      success: true,
      message: student.status === StudentStatus.active ? "Talaba arxivga o'tkazildi" : "Sabab saqlandi",
    };
  }

  /** Arxivdan qaytarish (tarix audit jurnalida qoladi) */
  async restoreStudent(id: number, actor: { id: number; role: string }) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: { id: true, status: true, branch_id: true, archived_at: true, archived_reason: true },
    });
    if (!student) throw new NotFoundException("Talaba topilmadi");
    await this.prisma.$raw().$transaction(async (tx) => {
      await tx.student.update({
        where: { id },
        data: { status: StudentStatus.active, archived_at: null, archived_reason: null, archived_by: null },
      });
      await tx.auditLog.create({
        data: {
          branch_id: student.branch_id, actor_id: actor.id, actor_role: actor.role, action: "student.restore",
          entity: "Student", entity_id: id,
          before: { status: student.status, archived_at: student.archived_at, reason: student.archived_reason },
          after: { status: "active" },
        },
      });
    });
    return { success: true, message: "Talaba arxivdan qaytarildi" };
  }

  // 6. deleteStudent
  async deleteStudent(id: number) {
    const student = await this.prisma.student.findUnique({
      where: { id },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }

    await this.prisma.student.update({
      where: { id },
      data: {
        status: StudentStatus.inactive,
        ...(student.status === StudentStatus.active
          ? { archived_at: new Date(), archived_reason: "O'chirildi", archived_by: currentUserId() ?? null }
          : {}),
      },
    });

    if (student.photo) {
      const fs = require("fs");
      const path = `./src/uploads/${student.photo}`;
      if (fs.existsSync(path)) {
        fs.unlinkSync(path);
      }
    }

    return {
      success: true,
      message: "Student deleted successfully",
    };
  }

  // 7. searchStudents
  async searchStudents(search: string) {
    const students = await this.prisma.student.findMany({
      where: {
        status: StudentStatus.active,
        full_name: {
          contains: search,
          mode: "insensitive",
        },
      },
      select: {
        id: true,
        full_name: true,
        username: true,
        phone: true,
        photo: true,
      },
      take: 10,
    });

    return {
      success: true,
      data: students,
    };
  }

  async createHomeworkAnswer(
    homeworkId: number,
    currentUser: { id: number },
    payload: CreateHomeworkAnswerDto,
    filenames: string[] = [],
  ) {
    const existHomework = await this.prisma.homework.findFirst({
      where: {
        id: homeworkId,
      },
    });
    if (!existHomework) {
      throw new NotFoundException("Homework not found with this id");
    }

    const isMember = await this.prisma.studentGroup.findFirst({
      where: {
        student_id: currentUser.id,
        group_id: existHomework.group_id,
        status: "active",
      },
    });
    if (!isMember) {
      throw new NotFoundException("Homework not found with this id");
    }

    const existHomeworkAnswer =
      await this.prisma.homeworkAnswerStudent.findFirst({
        where: {
          homework_id: homeworkId,
          student_id: currentUser.id,
        },
      });

    if (existHomeworkAnswer) {
      throw new ConflictException("You have already answered this homework");
    }

    await this.prisma.homeworkAnswerStudent.create({
      data: {
        homework_id: homeworkId,
        student_id: currentUser.id,
        title: payload.title,
        file: filenames.length ? JSON.stringify(filenames) : null,
      },
    });

    return {
      success: true,
      message: "Homework answer recorded",
    };
  }
}
