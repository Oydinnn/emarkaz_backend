import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { BonusKind } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import { BONUS, BONUS_RULES, BONUS_START, streakReward } from "./bonus.rules";

type Wanted = { amount: number; kind: BonusKind; note: string; created_at: Date };
type Rec = {
  id: number; isPresent: boolean; excused: boolean; is_trial: boolean; late_minutes: number | null;
  date: string; extra: boolean;
};

const AUTO_KINDS: BonusKind[] = ["ATTENDANCE", "STREAK", "MONTH_PERFECT", "MONTH_PUNCTUAL"];
const ddmm = (key: string) => key.slice(8, 10) + "." + key.slice(5, 7);
const atNoon = (key: string) => new Date(`${key}T12:00:00.000+05:00`);

@Injectable()
export class BonusService {
  private readonly logger = new Logger(BonusService.name);
  constructor(private prisma: PrismaService) {}

  /** Talabaning shu guruhdagi yo'qlamalari (BONUS_START dan), sana bo'yicha */
  private async records(studentId: number, groupId: number): Promise<Rec[]> {
    const rows = await this.prisma.$raw().attendance.findMany({
      where: {
        student_id: studentId,
        lesson: { group_id: groupId, status: "active", lesson_date: { gte: new Date(`${BONUS_START}T00:00:00.000Z`) } },
      },
      select: {
        id: true, isPresent: true, excused: true, is_trial: true, late_minutes: true,
        lesson: { select: { lesson_date: true, is_extra: true } },
      },
    });
    return rows
      .map((r) => ({
        id: r.id, isPresent: r.isPresent, excused: r.excused, is_trial: r.is_trial, late_minutes: r.late_minutes,
        date: r.lesson.lesson_date.toISOString().slice(0, 10), extra: r.lesson.is_extra,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Ketma-ket kelish: probniy hisobga kirmaydi, sababli — to'xtatadi, lekin buzmaydi, kelmadi — 0 */
  private walkStreak(recs: Rec[], onStep?: (n: number, r: Rec) => void) {
    let n = 0;
    let best = 0;
    for (const r of recs) {
      if (r.is_trial) continue;
      if (r.isPresent) {
        n += 1;
        best = Math.max(best, n);
        onStep?.(n, r);
      } else if (!r.excused) {
        n = 0;
      }
    }
    return { current: n, best };
  }

  /** Talabaning shu guruh bo'yicha avtomatik bonuslarini qayta hisoblab, bazani moslaydi */
  async recompute(studentId: number, groupId: number) {
    const db = this.prisma.$raw();
    const student = await db.student.findUnique({ where: { id: studentId }, select: { branch_id: true } });
    const group = await db.group.findUnique({ where: { id: groupId }, select: { name: true } });
    if (!student || !group) return;

    const recs = await this.records(studentId, groupId);
    const wanted = new Map<string, Wanted>();

    // 1) Darsga kelish
    for (const r of recs) {
      if (!r.isPresent || r.is_trial) continue;
      const late = (r.late_minutes ?? 0) > 0;
      wanted.set(`att:${r.id}`, {
        amount: late ? BONUS.LATE : BONUS.PRESENT,
        kind: "ATTENDANCE",
        note: `${group.name} · ${ddmm(r.date)}${r.extra ? " · qo'shimcha dars" : ""}${late ? ` · ${r.late_minutes} daq. kech` : ""}`,
        created_at: atNoon(r.date),
      });
    }

    // 2) Ketma-ket kelish
    this.walkStreak(recs, (n, r) => {
      const amount = streakReward(n);
      if (!amount) return;
      wanted.set(`streak:${studentId}:${r.id}:${n}`, {
        amount, kind: "STREAK", note: `🔥 ${n} ta dars ketma-ket · ${group.name}`, created_at: atNoon(r.date),
      });
    });

    // 3) Oy bonuslari — faqat tugagan oylar uchun
    const thisMonth = tashkentDateKey(new Date()).slice(0, 7);
    const byMonth = new Map<string, Rec[]>();
    for (const r of recs) {
      if (r.is_trial) continue;
      const m = r.date.slice(0, 7);
      if (m >= thisMonth) continue;
      byMonth.set(m, [...(byMonth.get(m) ?? []), r]);
    }
    for (const [m, list] of byMonth) {
      const [y, mo] = m.split("-").map(Number);
      const award = new Date(Date.UTC(y, mo, 1, 4, 0)); // keyingi oyning 1-kuni 09:00 (Toshkent)
      const main = list.filter((r) => !r.extra);
      if (main.length > 0 && main.every((r) => r.isPresent)) {
        wanted.set(`mperf:${studentId}:${groupId}:${m}`, {
          amount: BONUS.MONTH_PERFECT, kind: "MONTH_PERFECT",
          note: `${m} oyida birorta dars qoldirmagan · ${group.name}`, created_at: award,
        });
      }
      const present = list.filter((r) => r.isPresent);
      if (present.length > 0 && present.every((r) => !(r.late_minutes ?? 0))) {
        wanted.set(`mpunc:${studentId}:${groupId}:${m}`, {
          amount: BONUS.MONTH_PUNCTUAL, kind: "MONTH_PUNCTUAL",
          note: `${m} oyida hech kech qolmagan · ${group.name}`, created_at: award,
        });
      }
    }

    const existing = await db.bonusTransaction.findMany({
      where: { student_id: studentId, group_id: groupId, kind: { in: AUTO_KINDS } },
      select: { id: true, source_key: true, amount: true, note: true },
    });
    await db.$transaction(async (tx) => {
      for (const e of existing) {
        const w = e.source_key ? wanted.get(e.source_key) : undefined;
        if (!w) {
          await tx.bonusTransaction.delete({ where: { id: e.id } });
        } else {
          if (w.amount !== e.amount || w.note !== e.note) {
            await tx.bonusTransaction.update({ where: { id: e.id }, data: { amount: w.amount, note: w.note } });
          }
          wanted.delete(e.source_key!);
        }
      }
      if (wanted.size) {
        await tx.bonusTransaction.createMany({
          data: [...wanted].map(([key, w]) => ({
            branch_id: student.branch_id, student_id: studentId, group_id: groupId,
            amount: w.amount, kind: w.kind, source_key: key, note: w.note, created_at: w.created_at,
          })),
          skipDuplicates: true,
        });
      }
    });
  }

  /** Bir nechta talaba uchun; xato bo'lsa yo'qlama saqlanishiga ta'sir qilmaydi */
  async recomputeSafe(studentIds: number[], groupId: number) {
    for (const sid of [...new Set(studentIds)]) {
      try {
        await this.recompute(sid, groupId);
      } catch (e: any) {
        this.logger.warn(`Bonus hisoblanmadi (talaba ${sid}, guruh ${groupId}): ${e?.message ?? e}`);
      }
    }
  }

  /** Hamma talabalar uchun (server yoqilganda va har soatda) */
  async recomputeAll() {
    const db = this.prisma.$raw();
    const atts = await db.attendance.findMany({
      where: { lesson: { lesson_date: { gte: new Date(`${BONUS_START}T00:00:00.000Z`) } } },
      select: { student_id: true, lesson: { select: { group_id: true } } },
    });
    const auto = await db.bonusTransaction.findMany({
      where: { kind: { in: AUTO_KINDS }, group_id: { not: null } },
      select: { student_id: true, group_id: true },
      distinct: ["student_id", "group_id"],
    });
    const pairs = new Set<string>();
    for (const a of atts) pairs.add(`${a.student_id}:${a.lesson.group_id}`);
    for (const a of auto) pairs.add(`${a.student_id}:${a.group_id}`);
    for (const p of pairs) {
      const [sid, gid] = p.split(":").map(Number);
      await this.recomputeSafe([sid], gid);
    }
    return pairs.size;
  }

  /** Balans, ketma-ketlik, nishon va tarix */
  async summary(studentId: number, limit = 200) {
    const db = this.prisma.$raw();
    const agg = await db.bonusTransaction.aggregate({ where: { student_id: studentId }, _sum: { amount: true } });
    const history = await db.bonusTransaction.findMany({
      where: { student_id: studentId },
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
      take: limit,
      select: { id: true, amount: true, kind: true, note: true, created_at: true },
    });

    // Faol guruhlar bo'yicha hozirgi va eng yaxshi ketma-ketlik
    const memberships = await db.studentGroup.findMany({
      where: { student_id: studentId, status: "active" },
      select: { group_id: true, groups: { select: { name: true } } },
    });
    let current = 0;
    let best = 0;
    let currentGroup: string | null = null;
    for (const m of memberships) {
      const s = this.walkStreak(await this.records(studentId, m.group_id));
      if (s.current > current) {
        current = s.current;
        currentGroup = m.groups.name;
      }
      best = Math.max(best, s.best);
    }
    const badge = best >= 20 ? "gold" : best >= 10 ? "silver" : best >= 5 ? "bronze" : null;
    const next = [5, 10, 20].find((n) => n > current) ?? (Math.floor(current / 20) + 1) * 20;

    return {
      success: true,
      data: {
        balance: agg._sum.amount ?? 0,
        streak: { current, best, group: currentGroup, next, badge },
        rules: BONUS_RULES,
        history,
      },
    };
  }

  /** Guruh talabalari: balans va shu guruhdagi ketma-ketlik (ustoz/admin uchun) */
  async groupSummary(groupId: number, actor: { id: number; role: string }) {
    const db = this.prisma.$raw();
    const group = await db.group.findUnique({ where: { id: groupId }, select: { id: true, branch_id: true } });
    if (!group) throw new NotFoundException("Guruh topilmadi");
    if (actor.role === "TEACHER") {
      const own = await db.groupTeacher.findFirst({ where: { group_id: groupId, teacher_id: actor.id, status: "active" } });
      if (!own) throw new ForbiddenException("Siz bu guruhning ustozi emassiz");
    }
    const members = await db.studentGroup.findMany({ where: { group_id: groupId }, select: { student_id: true } });
    const ids = [...new Set(members.map((m) => m.student_id))];
    const sums = await db.bonusTransaction.groupBy({
      by: ["student_id"], where: { student_id: { in: ids } }, _sum: { amount: true },
    });
    const bal = new Map(sums.map((s) => [s.student_id, s._sum.amount ?? 0]));
    const today = tashkentDateKey(new Date());
    const given = await db.bonusTransaction.findMany({
      where: {
        source_key: {
          in: ids.flatMap((id) => [`tbonus:${id}:${groupId}:${today}`, `tpen:${id}:${groupId}:${today}`]),
        },
      },
      select: { student_id: true, source_key: true },
    });
    const givenToday = new Set(given.filter((g) => g.source_key!.startsWith("tbonus:")).map((g) => g.student_id));
    const penaltyToday = new Set(given.filter((g) => g.source_key!.startsWith("tpen:")).map((g) => g.student_id));
    const data: Record<number, { balance: number; streak: number; given_today: boolean; penalized_today: boolean }> = {};
    for (const id of ids) {
      const s = this.walkStreak(await this.records(id, groupId));
      data[id] = {
        balance: bal.get(id) ?? 0, streak: s.current,
        given_today: givenToday.has(id), penalized_today: penaltyToday.has(id),
      };
    }
    return { success: true, data, teacher_max: BONUS.TEACHER_MAX };
  }

  /** Ustoz o'z guruhidagi talabaga bonus beradi: 1..100, izoh bilan, kuniga 1 marta, ayira olmaydi */
  async teacherGive(
    dto: { group_id: number; student_id: number; amount: number; note: string },
    teacher: { id: number; role: string },
  ) {
    const db = this.prisma.$raw();
    if (dto.amount < 1 || dto.amount > BONUS.TEACHER_MAX) {
      throw new BadRequestException(`Ustoz bir martada 1 dan ${BONUS.TEACHER_MAX} gacha bonus bera oladi`);
    }
    const own = await db.groupTeacher.findFirst({
      where: { group_id: dto.group_id, teacher_id: teacher.id, status: "active" },
      select: { group: { select: { name: true, branch_id: true } }, teacher: { select: { full_name: true } } },
    });
    if (!own) throw new ForbiddenException("Siz bu guruhning ustozi emassiz");
    const member = await db.studentGroup.findFirst({
      where: { group_id: dto.group_id, student_id: dto.student_id, status: "active" },
      select: { id: true },
    });
    if (!member) throw new BadRequestException("Talaba bu guruhda emas");

    const today = tashkentDateKey(new Date());
    const key = `tbonus:${dto.student_id}:${dto.group_id}:${today}`;
    const exists = await db.bonusTransaction.findUnique({ where: { source_key: key }, select: { id: true } });
    if (exists) throw new BadRequestException("Bu talabaga bugun bonus berilgan (kuniga 1 marta)");

    const note = `Ustoz ${own.teacher.full_name}: ${dto.note.trim()} · ${own.group.name}`;
    return db.$transaction(async (tx) => {
      const row = await tx.bonusTransaction.create({
        data: {
          branch_id: own.group.branch_id, student_id: dto.student_id, group_id: dto.group_id,
          amount: dto.amount, kind: "MANUAL", source_key: key, note, created_by: teacher.id,
        },
      });
      await tx.auditLog.create({
        data: {
          branch_id: own.group.branch_id, actor_id: teacher.id, actor_role: teacher.role,
          action: "bonus.teacher", entity: "BonusTransaction", entity_id: row.id,
          after: { student_id: dto.student_id, group_id: dto.group_id, amount: dto.amount, note },
        },
      });
      return { success: true, message: `${dto.amount} bonus so'm berildi` };
    });
  }

  /** Ustoz jazo sifatida ayiradi: 1..100, izoh majburiy, kuniga 1 marta, balans minusga tushmaydi */
  async teacherPenalty(
    dto: { group_id: number; student_id: number; amount: number; note: string },
    teacher: { id: number; role: string },
  ) {
    const db = this.prisma.$raw();
    if (dto.amount < 1 || dto.amount > BONUS.TEACHER_MAX) {
      throw new BadRequestException(`Ustoz bir martada 1 dan ${BONUS.TEACHER_MAX} gacha ayira oladi`);
    }
    if (dto.note.trim().length < 5) throw new BadRequestException("Sababini yozing (kamida 5 ta belgi)");
    const own = await db.groupTeacher.findFirst({
      where: { group_id: dto.group_id, teacher_id: teacher.id, status: "active" },
      select: { group: { select: { name: true, branch_id: true } }, teacher: { select: { full_name: true } } },
    });
    if (!own) throw new ForbiddenException("Siz bu guruhning ustozi emassiz");
    const member = await db.studentGroup.findFirst({
      where: { group_id: dto.group_id, student_id: dto.student_id, status: "active" },
      select: { id: true },
    });
    if (!member) throw new BadRequestException("Talaba bu guruhda emas");

    const today = tashkentDateKey(new Date());
    const key = `tpen:${dto.student_id}:${dto.group_id}:${today}`;
    const note = `Jazo · Ustoz ${own.teacher.full_name}: ${dto.note.trim()} · ${own.group.name}`;
    return db.$transaction(async (tx) => {
      // Balans bir vaqtda ikki marta sarflanmasin (do'kon xaridi bilan ham)
      await tx.$queryRaw`SELECT id FROM "Student" WHERE id = ${dto.student_id} FOR UPDATE`;
      const exists = await tx.bonusTransaction.findUnique({ where: { source_key: key }, select: { id: true } });
      if (exists) throw new BadRequestException("Bu talabadan bugun ayirilgan (kuniga 1 marta)");
      const agg = await tx.bonusTransaction.aggregate({ where: { student_id: dto.student_id }, _sum: { amount: true } });
      const balance = agg._sum.amount ?? 0;
      if (balance < dto.amount) {
        throw new BadRequestException(
          balance > 0 ? `Balansda faqat ${balance} bonus so'm bor` : "Talabaning balansi bo'sh, ayirib bo'lmaydi",
        );
      }
      const row = await tx.bonusTransaction.create({
        data: {
          branch_id: own.group.branch_id, student_id: dto.student_id, group_id: dto.group_id,
          amount: -dto.amount, kind: "MANUAL", source_key: key, note, created_by: teacher.id,
        },
      });
      await tx.auditLog.create({
        data: {
          branch_id: own.group.branch_id, actor_id: teacher.id, actor_role: teacher.role,
          action: "bonus.teacher.penalty", entity: "BonusTransaction", entity_id: row.id,
          after: { student_id: dto.student_id, group_id: dto.group_id, amount: -dto.amount, note },
        },
      });
      return { success: true, message: `${dto.amount} bonus so'm ayirildi` };
    });
  }

  /** Admin qo'lda beradi yoki ayiradi */
  async manual(studentId: number, amount: number, note: string, actor: { id: number; role: string }) {
    const db = this.prisma.$raw();
    const student = await db.student.findUnique({ where: { id: studentId }, select: { id: true, branch_id: true } });
    if (!student) throw new NotFoundException("Talaba topilmadi");
    return db.$transaction(async (tx) => {
      const agg = await tx.bonusTransaction.aggregate({ where: { student_id: studentId }, _sum: { amount: true } });
      const balance = agg._sum.amount ?? 0;
      if (amount < 0 && balance + amount < 0) {
        throw new BadRequestException(`Balansda faqat ${balance} bonus so'm bor`);
      }
      const row = await tx.bonusTransaction.create({
        data: {
          branch_id: student.branch_id, student_id: studentId, amount, kind: "MANUAL",
          note: note.trim(), created_by: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          branch_id: student.branch_id, actor_id: actor.id, actor_role: actor.role,
          action: "bonus.manual", entity: "BonusTransaction", entity_id: row.id,
          after: { student_id: studentId, amount, note: row.note },
        },
      });
      return {
        success: true,
        message: amount > 0 ? `${amount} bonus so'm berildi` : `${-amount} bonus so'm ayirildi`,
        balance: balance + amount,
      };
    });
  }
}
