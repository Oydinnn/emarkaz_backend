import { BadRequestException, Injectable } from "@nestjs/common";
import { HomeworkStatus, Role } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { tashkentNow } from "src/common/utils/lesson-time";
import { effectiveDeadline } from "./deadline";

type Actor = { id: number; role: Role };

@Injectable()
export class HomeworkStatsService {
  constructor(private prisma: PrismaService) {}

  /**
   * Tekshirilmagan javoblar: ustoz — o'z guruhlari, admin — hamma guruhlar.
   * [{ group_id, group, count, oldest_at }], eng uzoq kutgani tepada
   */
  async pendingSummary(actor: Actor) {
    const rows = await this.prisma.homeworkAnswerStudent.findMany({
      where: {
        homeworkStatus: HomeworkStatus.PENDING,
        homework: {
          groups: {
            status: "active",
            ...(actor.role === Role.TEACHER
              ? { groupTeachers: { some: { teacher_id: actor.id, status: "active" } } }
              : {}),
          },
        },
      },
      select: { created_at: true, homework: { select: { group_id: true, groups: { select: { name: true } } } } },
    });
    const by = new Map<number, { group_id: number; group: string; count: number; oldest_at: Date }>();
    for (const r of rows) {
      const gid = r.homework.group_id;
      const cur = by.get(gid) ?? { group_id: gid, group: r.homework.groups.name, count: 0, oldest_at: r.created_at };
      cur.count++;
      if (r.created_at < cur.oldest_at) cur.oldest_at = r.created_at;
      by.set(gid, cur);
    }
    const groups = [...by.values()].sort((a, b) => a.oldest_at.getTime() - b.oldest_at.getTime());
    return { success: true, data: { total: rows.length, groups } };
  }

  /** Oy bo'yicha uy vazifa hisoboti (shu oyda berilgan vazifalar): guruh va ustoz kesimida */
  async report(monthRaw?: string) {
    const month = monthRaw || tashkentNow().dateKey.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException("Oy YYYY-MM ko'rinishida bo'lsin");
    const [y, m] = month.split("-").map(Number);
    const from = new Date(`${month}-01T00:00:00+05:00`);
    const to = new Date(`${new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7)}-01T00:00:00+05:00`);

    const homeworks = await this.prisma.homework.findMany({
      where: { created_at: { gte: from, lt: to } },
      select: {
        id: true, group_id: true, deadline: true, created_at: true,
        groups: {
          select: {
            name: true,
            groupTeachers: { where: { status: "active" }, select: { teacher: { select: { id: true, full_name: true } } } },
          },
        },
        homeworkAnswerStudents: {
          select: {
            created_at: true, homeworkStatus: true,
            homeworkResults: { select: { grade: true, created_at: true }, orderBy: { created_at: "asc" }, take: 1 },
          },
        },
      },
    });
    const groupIds = [...new Set(homeworks.map((h) => h.group_id))];
    const members = groupIds.length
      ? await this.prisma.studentGroup.findMany({
          where: { group_id: { in: groupIds }, status: "active", students: { status: "active" } },
          select: { group_id: true, created_at: true },
        })
      : [];

    type Acc = {
      given: number; expected: number; submitted: number; late: number; pending: number;
      gradeSum: number; graded: number; checkHours: number; checked: number;
    };
    const blank = (): Acc => ({ given: 0, expected: 0, submitted: 0, late: 0, pending: 0, gradeSum: 0, graded: 0, checkHours: 0, checked: 0 });
    const byGroup = new Map<number, Acc & { name: string; teachers: string[] }>();
    const byTeacher = new Map<number, Acc & { name: string; groups: Set<string> }>();
    const total = blank();

    const add = (a: Acc, b: Acc) => (Object.keys(b) as (keyof Acc)[]).forEach((k) => (a[k] += b[k]));

    for (const hw of homeworks) {
      const due = effectiveDeadline(hw);
      const one = blank();
      one.given = 1;
      one.expected = members.filter((mm) => mm.group_id === hw.group_id && mm.created_at <= hw.created_at).length;
      for (const a of hw.homeworkAnswerStudents) {
        one.submitted++;
        if (a.created_at > due) one.late++;
        if (a.homeworkStatus === HomeworkStatus.PENDING) one.pending++;
        const r = a.homeworkResults[0];
        if (r) {
          one.gradeSum += r.grade;
          one.graded++;
          one.checkHours += Math.max(0, (r.created_at.getTime() - a.created_at.getTime()) / 3600_000);
          one.checked++;
        }
      }
      if (one.submitted > one.expected) one.expected = one.submitted;
      add(total, one);
      const teachers = hw.groups.groupTeachers.map((t) => t.teacher);
      const g = byGroup.get(hw.group_id) ?? { ...blank(), name: hw.groups.name, teachers: teachers.map((t) => t.full_name) };
      add(g, one);
      byGroup.set(hw.group_id, g);
      for (const t of teachers) {
        const tr = byTeacher.get(t.id) ?? { ...blank(), name: t.full_name, groups: new Set<string>() };
        add(tr, one);
        tr.groups.add(hw.groups.name);
        byTeacher.set(t.id, tr);
      }
    }

    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
    const view = (a: Acc) => ({
      given: a.given, expected: a.expected, submitted: a.submitted,
      submit_rate: pct(a.submitted, a.expected), late: a.late, late_rate: pct(a.late, a.submitted),
      avg_grade: a.graded ? Math.round(a.gradeSum / a.graded) : null,
      avg_check_hours: a.checked ? Math.round((a.checkHours / a.checked) * 10) / 10 : null,
      pending: a.pending,
    });

    return {
      success: true,
      data: {
        month,
        total: view(total),
        groups: [...byGroup.entries()]
          .map(([id, g]) => ({ id, name: g.name, teachers: g.teachers, ...view(g) }))
          .sort((a, b) => b.given - a.given),
        teachers: [...byTeacher.entries()]
          .map(([id, t]) => ({ id, name: t.name, groups: [...t.groups], ...view(t) }))
          .sort((a, b) => b.given - a.given),
      },
    };
  }
}
