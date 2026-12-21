import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma, TeacherBonusKind } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import { BONUS_START } from "./bonus.rules";
import { monthName } from "./rating.service";

/** Ustozlar uchun bonus so'm qoidalari */
export const TEACHER_BONUS = {
  THANKS: 50, // hamkasbidan rahmat
  BIRTHDAY: 500, // tug'ilgan kun
  ATTENDANCE: 1000, // oylik davomat 90%+
  ATTENDANCE_MIN_PCT: 90,
  BEST: 3000, // oyning eng yaxshi ustozi
  MIN_LESSONS: 8, // oylik bonuslar uchun kamida shuncha dars
  BEST_MIN_STUDENTS: 3, // oyning ustozi uchun kamida shuncha talaba
  MANUAL_MAX: 100000,
};

export const TEACHER_BONUS_RULES = [
  { text: "Hamkasbingizdan rahmat olsangiz", amount: TEACHER_BONUS.THANKS },
  { text: "Tug'ilgan kuningizda", amount: TEACHER_BONUS.BIRTHDAY },
  { text: `Oy davomida guruhlaringiz davomati ${TEACHER_BONUS.ATTENDANCE_MIN_PCT}% va undan yuqori`, amount: TEACHER_BONUS.ATTENDANCE },
  { text: "Oyning eng yaxshi ustozi", amount: TEACHER_BONUS.BEST },
];

const tz = (key: string) => new Date(`${key}T00:00:00.000+05:00`);
const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};
const prevMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
};

/** Oyning ustozini aniqlashda hisobga olinadigan talaba bonuslari (admin/ustoz qo'lda bergani va xarid kirmaydi) */
const MERIT_KINDS = ["ATTENDANCE", "STREAK", "MONTH_PERFECT", "MONTH_PUNCTUAL", "EXAM"] as const;

type Tx = Prisma.TransactionClient;

@Injectable()
export class TeacherBonusService {
  private readonly logger = new Logger(TeacherBonusService.name);
  constructor(private prisma: PrismaService) {}

  private db() {
    return this.prisma.$raw();
  }

  async balance(teacherId: number, tx?: Tx) {
    const agg = await (tx ?? this.db()).teacherBonus.aggregate({ where: { teacher_id: teacherId }, _sum: { amount: true } });
    return agg._sum.amount ?? 0;
  }

  async balances(teacherIds: number[]) {
    if (!teacherIds.length) return new Map<number, number>();
    const rows = await this.db().teacherBonus.groupBy({
      by: ["teacher_id"],
      where: { teacher_id: { in: teacherIds } },
      _sum: { amount: true },
    });
    return new Map(rows.map((r) => [r.teacher_id, r._sum.amount ?? 0]));
  }

  /** Avtomatik bonus: kalit bo'yicha bir marta yoziladi. true — yangi yozildi */
  async award(teacherId: number, kind: TeacherBonusKind, amount: number, key: string, note: string) {
    const t = await this.db().teacher.findUnique({ where: { id: teacherId }, select: { branch_id: true } });
    if (!t) return false;
    try {
      await this.db().teacherBonus.create({
        data: { branch_id: t.branch_id, teacher_id: teacherId, kind, amount, source_key: key, note },
      });
      return true;
    } catch (e: any) {
      if (e?.code === "P2002") return false; // allaqachon berilgan
      throw e;
    }
  }

  async revoke(key: string) {
    await this.db().teacherBonus.deleteMany({ where: { source_key: key } });
  }

  /** Rahmat olgani uchun (xato bo'lsa rahmatning o'zi buzilmaydi) */
  async onThanks(thanksId: number, toTeacherId: number, fromName: string) {
    try {
      await this.award(toTeacherId, "THANKS", TEACHER_BONUS.THANKS, `tthanks:${thanksId}`, `💐 Rahmat: ${fromName}`);
    } catch (e: any) {
      this.logger.warn(`Rahmat bonusi yozilmadi: ${e?.message ?? e}`);
    }
  }

  /** Admin qo'lda beradi */
  async manual(teacherId: number, amount: number, note: string, actor: { id: number; role: string }, branchId: number) {
    if (!Number.isInteger(amount) || amount < 1 || amount > TEACHER_BONUS.MANUAL_MAX) {
      throw new BadRequestException(`Summa 1 dan ${TEACHER_BONUS.MANUAL_MAX} gacha bo'lsin`);
    }
    const t = await this.db().teacher.findFirst({ where: { id: teacherId, branch_id: branchId }, select: { id: true } });
    if (!t) throw new NotFoundException("Ustoz topilmadi");
    await this.db().$transaction(async (tx) => {
      const row = await tx.teacherBonus.create({
        data: { branch_id: branchId, teacher_id: teacherId, kind: "MANUAL", amount, note: note.trim(), created_by: actor.id },
      });
      await tx.auditLog.create({
        data: {
          branch_id: branchId, actor_id: actor.id, actor_role: actor.role, action: "teacher_bonus.manual",
          entity: "TeacherBonus", entity_id: row.id, after: { teacher_id: teacherId, amount, note },
        },
      });
    });
    return { success: true, message: `+${amount} bonus so'm berildi` };
  }

  /** Ustozning o'z bonuslari */
  async my(teacherId: number) {
    const [balance, history] = await Promise.all([
      this.balance(teacherId),
      this.db().teacherBonus.findMany({
        where: { teacher_id: teacherId },
        orderBy: { id: "desc" },
        take: 100,
        select: { id: true, amount: true, kind: true, note: true, created_at: true },
      }),
    ]);
    return { success: true, data: { balance, history, rules: TEACHER_BONUS_RULES } };
  }

  /** Filialdagi so'nggi "oyning ustozi" */
  async lastBest(branchId: number) {
    const row = await this.db().teacherBonus.findFirst({
      where: { branch_id: branchId, kind: "BEST" },
      orderBy: { id: "desc" },
      select: { teacher_id: true, source_key: true, teacher: { select: { full_name: true, photo: true } } },
    });
    if (!row) return null;
    const month = row.source_key?.split(":")[2] ?? "";
    return {
      teacher_id: row.teacher_id, full_name: row.teacher.full_name, photo: row.teacher.photo,
      month, label: month ? monthName(month) : "",
    };
  }

  /** Ustozning oydagi darslari: dars kimniki yozilgan bo'lsa; yozilmagan bo'lsa — guruh ustozi */
  private lessonWhere(teacherId: number, from: Date, to: Date): Prisma.LessonWhereInput {
    return {
      status: "active",
      lesson_date: { gte: from, lt: to },
      OR: [
        { teacher_id: teacherId },
        { teacher_id: null, groups: { groupTeachers: { some: { teacher_id: teacherId } } } },
      ],
    };
  }

  /** O'tgan oy uchun davomat va "oyning ustozi" bonuslari (oy boshida, bir marta) */
  async monthly(now = new Date()) {
    const m = prevMonth(tashkentDateKey(now).slice(0, 7));
    if (m < BONUS_START.slice(0, 7)) return { attendance: 0, best: 0 };
    const from = tz(`${m}-01`);
    const to = tz(`${nextMonth(m)}-01`);
    const db = this.db();
    const teachers = await db.teacher.findMany({
      where: { status: "active" },
      select: { id: true, branch_id: true, full_name: true },
    });

    let attendance = 0;
    const cand = new Map<number, { id: number; avg: number; sum: number }[]>();
    for (const t of teachers) {
      const lessons = await db.lesson.findMany({ where: this.lessonWhere(t.id, from, to), select: { id: true, group_id: true } });
      if (lessons.length < TEACHER_BONUS.MIN_LESSONS) continue;
      const lessonIds = lessons.map((l) => l.id);

      // Davomat: sababli va probniylar hisobga olinmaydi; kech kelgan — kelgan
      const att = await db.attendance.groupBy({
        by: ["isPresent"],
        where: { lesson_id: { in: lessonIds }, is_trial: false, NOT: { isPresent: false, excused: true } },
        _count: { _all: true },
      });
      const total = att.reduce((a, r) => a + r._count._all, 0);
      const present = att.find((r) => r.isPresent)?._count._all ?? 0;
      const pct = total ? (present / total) * 100 : 0;
      if (total && pct >= TEACHER_BONUS.ATTENDANCE_MIN_PCT) {
        const ok = await this.award(
          t.id, "ATTENDANCE", TEACHER_BONUS.ATTENDANCE, `tatt:${t.id}:${m}`,
          `📊 ${monthName(m)}: guruhlar davomati ${Math.round(pct)}%`,
        );
        if (ok) attendance++;
      }

      // Oyning ustozi uchun: talabalar yig'gan bonus, talaba boshiga o'rtacha
      const students = await db.attendance.findMany({
        where: { lesson_id: { in: lessonIds }, is_trial: false },
        distinct: ["student_id"],
        select: { student_id: true },
      });
      if (students.length < TEACHER_BONUS.BEST_MIN_STUDENTS) continue;
      const groupIds = [...new Set(lessons.map((l) => l.group_id))];
      const sum =
        (
          await db.bonusTransaction.aggregate({
            where: {
              group_id: { in: groupIds },
              student_id: { in: students.map((s) => s.student_id) },
              kind: { in: [...MERIT_KINDS] },
              created_at: { gte: from, lt: to },
            },
            _sum: { amount: true },
          })
        )._sum.amount ?? 0;
      const list = cand.get(t.branch_id) ?? [];
      list.push({ id: t.id, avg: sum / students.length, sum });
      cand.set(t.branch_id, list);
    }

    let best = 0;
    for (const [branchId, list] of cand) {
      list.sort((a, b) => b.avg - a.avg || b.sum - a.sum || a.id - b.id);
      const w = list[0];
      if (!w || w.sum <= 0) continue;
      const ok = await this.award(
        w.id, "BEST", TEACHER_BONUS.BEST, `tbest:${branchId}:${m}`,
        `🏆 ${monthName(m)} oyining eng yaxshi ustozi`,
      );
      if (ok) best++;
    }
    return { attendance, best };
  }
}
