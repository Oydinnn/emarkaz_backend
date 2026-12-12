import { ConflictException, NotFoundException } from "@nestjs/common";
import { Status } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";

// Guruh qoidalari: qat'iy taqiqlar (errors) va ogohlantirishlar (warnings).
// force=true faqat ogohlantirishlarni o'tkazib yuboradi.

export type GroupPlan = {
  id?: number; // tahrirlanayotgan guruh (o'zi bilan solishtirilmaydi)
  room_id: number;
  course_id: number;
  start_date: Date;
  start_time: string;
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
    // Course.duration_hours ustunida DAQIQA saqlanadi
    const start = toMinutes(plan.start_time);
    const end = start + course.duration_hours;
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
      const otherStart = toMinutes(other.start_time);
      const otherEnd = otherStart + other.courses.duration_hours;
      const otherTo = addMonths(other.start_date, other.courses.duration_month);

      const sameTime = start < otherEnd && otherStart < end;
      const samePeriod = from < otherTo && other.start_date < to;
      if (!sameTime || !samePeriod) continue;

      const label = `"${other.name}" (${other.start_time} da)`;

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
