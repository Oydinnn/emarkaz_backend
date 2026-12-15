import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Status } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { timeForDay } from "src/common/utils/lesson-time";

// Guruh qoidalari: qat'iy taqiqlar (errors) va ogohlantirishlar (warnings).
// force=true faqat ogohlantirishlarni o'tkazib yuboradi.

export type GroupPlan = {
  id?: number; // tahrirlanayotgan guruh (o'zi bilan solishtirilmaydi)
  room_id: number;
  course_id: number;
  start_date: Date;
  start_time: string;
  day_times?: Record<string, string> | null;
  week_day: string[];
  max_student: number;
  teacherIds: number[];
  studentIds: number[];
};

export type GroupChanges = {
  schedule: boolean; // xona, kurs, sana, vaqt yoki kunlar o'zgardi
  room: boolean;
  limit: boolean; // max_student o'zgardi
  addedTeacherIds: number[];
  addedStudentIds: number[];
};

const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

const DAY_UZ: Record<string, string> = {
  MONDAY: "Dush", TUESDAY: "Sesh", WEDNESDAY: "Chor", THURSDAY: "Pay",
  FRIDAY: "Jum", SATURDAY: "Shan", SUNDAY: "Yak",
};

/** Kunlar vaqtini tozalaydi: faqat dars kunlari, "HH:mm", asosiy vaqtdan farqlilari; bo'sh bo'lsa null */
export function normalizeDayTimes(
  dayTimes: Record<string, string> | null | undefined, weekDays: string[], startTime: string,
): Record<string, string> | null {
  if (!dayTimes) return null;
  const out: Record<string, string> = {};
  for (const [day, time] of Object.entries(dayTimes)) {
    if (!weekDays.includes(day)) continue;
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new BadRequestException(`${DAY_UZ[day] ?? day} kuni uchun vaqt noto'g'ri: "${time}" (HH:mm bo'lishi kerak)`);
    }
    if (time !== startTime) out[day] = time;
  }
  return Object.keys(out).length ? out : null;
}

const addMonths = (date: Date, months: number) => {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
};

export async function assertGroupRules(
  prisma: PrismaService,
  plan: GroupPlan,
  changes: GroupChanges,
  force = false,
) {
  const room = await prisma.room.findFirst({
    where: { id: plan.room_id, status: Status.active },
  });
  if (!room) throw new NotFoundException("Bunday xona topilmadi yoki nofaol.");

  const course = await prisma.course.findFirst({
    where: { id: plan.course_id, status: Status.active },
  });
  if (!course) throw new NotFoundException("Bunday kurs topilmadi yoki nofaol.");

  const errors: string[] = [];
  const warnings: string[] = [];
  const studentCount = plan.studentIds.length;

  if ((changes.limit || changes.addedStudentIds.length) && studentCount > plan.max_student) {
    errors.push(`Guruh limiti ${plan.max_student} ta, tanlangan o'quvchilar ${studentCount} ta.`);
  }

  // Xona sig'imi: o'quvchilar soni yoki guruh limiti sig'imdan katta bo'lsa
  if (room.capacity && (changes.room || changes.limit || changes.addedStudentIds.length)) {
    const planned = Math.max(studentCount, plan.max_student);
    if (planned > room.capacity) {
      warnings.push(
        `"${room.name}" sig'imi ${room.capacity} kishi, guruhda ${planned} kishigacha bo'lishi mumkin.`,
      );
    }
  }

  // Butun jadval o'zgarsa hamma tekshiriladi, aks holda faqat yangi qo'shilganlar
  const teacherIds = changes.schedule ? plan.teacherIds : changes.addedTeacherIds;
  const studentIds = changes.schedule ? plan.studentIds : changes.addedStudentIds;

  if (changes.schedule || teacherIds.length || studentIds.length) {
    // Course.duration_hours ustunida DAQIQA saqlanadi. Har bir umumiy kun o'z vaqti bilan solishtiriladi
    const from = plan.start_date;
    const to = addMonths(from, course.duration_month);

    const others = await prisma.group.findMany({
      where: {
        status: Status.active,
        week_day: { hasSome: plan.week_day },
        ...(plan.id ? { id: { not: plan.id } } : {}),
      },
      include: {
        courses: true,
        groupTeachers: { include: { teacher: { select: { id: true, full_name: true } } } },
        studentGroups: {
          where: { status: Status.active },
          include: { students: { select: { id: true, full_name: true } } },
        },
      },
    });

    for (const other of others) {
      const otherTo = addMonths(other.start_date, other.courses.duration_month);
      const samePeriod = from < otherTo && other.start_date < to;
      if (!samePeriod) continue;

      // To'qnashgan birinchi kun (masalan Se 10:00)
      const clashDay = plan.week_day.find((d) => {
        if (!other.week_day.includes(d)) return false;
        const start = toMinutes(timeForDay(plan, d));
        const end = start + course.duration_hours;
        const otherStart = toMinutes(timeForDay(other, d));
        const otherEnd = otherStart + other.courses.duration_hours;
        return start < otherEnd && otherStart < end;
      });
      if (!clashDay) continue;

      const label = `"${other.name}" (${DAY_UZ[clashDay] ?? clashDay} ${timeForDay(other, clashDay)} da)`;

      if (changes.schedule && other.room_id === plan.room_id) {
        errors.push(`Xona band: ${label} guruhi bilan vaqt to'qnashmoqda.`);
      }
      for (const { teacher } of other.groupTeachers) {
        if (teacherIds.includes(teacher.id)) {
          errors.push(`O'qituvchi band: ${teacher.full_name}, ${label} guruhida darsi bor.`);
        }
      }
      for (const { students } of other.studentGroups) {
        if (studentIds.includes(students.id)) {
          warnings.push(`${students.full_name} shu vaqtda ${label} guruhida o'qiydi.`);
        }
      }
    }
  }

  if (errors.length) {
    throw new ConflictException(errors.join("\n"));
  }
  if (warnings.length && !force) {
    throw new ConflictException({
      statusCode: 409,
      code: "GROUP_WARNING",
      message: warnings.join("\n"),
      warnings,
    });
  }
}
