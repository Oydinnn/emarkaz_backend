import { BadRequestException, ForbiddenException, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { TelegramService, tgEscape } from "src/common/telegram/telegram.service";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import { BONUS_START } from "./bonus.rules";

type Actor = { id: number; role: string };
export type Scope = "group" | "course" | "branch";
export type Period = "week" | "month" | "all";

const MONTHS = ["Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun", "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr"];
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

const tz = (key: string) => new Date(`${key}T00:00:00.000+05:00`);
const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};
const prevMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
};

/**
 * Reyting: davr ichida YIG'ILGAN bonus so'm (do'kondagi xarid ayrilmaydi, admin jazosi ayriladi).
 * Oy g'oliblari: har bir kursning shu oydagi 1-o'rni (🏆 nishon, bonus berilmaydi).
 */
@Injectable()
export class RatingService {
  private readonly logger = new Logger(RatingService.name);
  private winnersCache = new Map<string, { at: number; data: Map<number, { month: string; course: string }[]> }>();

  constructor(private prisma: PrismaService, private tg: TelegramService) {}

  private db() {
    return this.prisma.$raw();
  }

  /** Davr chegaralari (Toshkent vaqti) */
  private range(period: Period, month?: string): { from: Date; to: Date; label: string } {
    const today = tashkentDateKey(new Date());
    if (month) {
      if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException("Oy YYYY-MM formatida");
      return { from: tz(`${month}-01`), to: tz(`${nextMonth(month)}-01`), label: monthName(month) };
    }
    if (period === "week") {
      const d = new Date(`${today}T12:00:00.000Z`);
      const dow = (d.getUTCDay() + 6) % 7; // dushanba = 0
      d.setUTCDate(d.getUTCDate() - dow);
      const monday = d.toISOString().slice(0, 10);
      const end = new Date(d);
      end.setUTCDate(end.getUTCDate() + 7);
      return { from: tz(monday), to: tz(end.toISOString().slice(0, 10)), label: "Shu hafta" };
    }
    if (period === "month") {
      const m = today.slice(0, 7);
      return { from: tz(`${m}-01`), to: tz(`${nextMonth(m)}-01`), label: monthName(m) };
    }
    return { from: tz(BONUS_START), to: tz("2100-01-01"), label: "Umumiy" };
  }

  private async branchOf(actor: Actor): Promise<number> {
    if (actor.role === "STUDENT") {
      const s = await this.db().student.findUnique({ where: { id: actor.id }, select: { branch_id: true } });
      if (!s) throw new ForbiddenException();
      return s.branch_id;
    }
    if (actor.role === "TEACHER") {
      const t = await this.db().teacher.findUnique({ where: { id: actor.id }, select: { branch_id: true } });
      if (!t) throw new ForbiddenException();
      return t.branch_id;
    }
    return currentBranchId();
  }

  /** Ishtirokchilar va hisobga olinadigan guruhlar */
  private async members(branchId: number, scope: Scope, groupId?: number, courseId?: number) {
    const db = this.db();
    const baseSg: Prisma.StudentGroupWhereInput = {
      status: "active",
      students: { status: "active", branch_id: branchId },
      groups: { status: "active", branch_id: branchId },
    };
    if (scope === "group") {
      if (!groupId) throw new BadRequestException("Guruhni tanlang");
      const sgs = await db.studentGroup.findMany({ where: { ...baseSg, group_id: groupId }, select: { student_id: true } });
      return { ids: [...new Set(sgs.map((s) => s.student_id))], groupIds: [groupId] as number[] | null };
    }
    if (scope === "course") {
      if (!courseId) throw new BadRequestException("Kursni tanlang");
      const groups = await db.group.findMany({ where: { branch_id: branchId, course_id: courseId }, select: { id: true } });
      const gIds = groups.map((g) => g.id);
      const sgs = await db.studentGroup.findMany({
        where: { ...baseSg, group_id: { in: gIds } }, select: { student_id: true },
      });
      return { ids: [...new Set(sgs.map((s) => s.student_id))], groupIds: gIds as number[] | null };
    }
    const studs = await db.student.findMany({
      where: { branch_id: branchId, status: "active", studentGroups: { some: { status: "active" } } },
      select: { id: true },
    });
    return { ids: studs.map((s) => s.id), groupIds: null as number[] | null };
  }

  /** Ballar: student_id -> yig'ilgan bonus (xaridsiz). Guruh/kurs bo'yicha — o'sha guruhlar bonusi + umumiy (admin) bonuslar */
  private async scores(ids: number[], groupIds: number[] | null, from: Date, to: Date) {
    if (!ids.length) return new Map<number, number>();
    const where: Prisma.BonusTransactionWhereInput = {
      student_id: { in: ids }, kind: { not: "PURCHASE" }, created_at: { gte: from, lt: to },
      ...(groupIds ? { OR: [{ group_id: { in: groupIds } }, { group_id: null }] } : {}),
    };
    const rows = await this.db().bonusTransaction.groupBy({ by: ["student_id"], where, _sum: { amount: true } });
    return new Map(rows.map((r) => [r.student_id, r._sum.amount ?? 0]));
  }

  /** O'rinlar: teng ball — teng o'rin (1, 2, 2, 4) */
  private rank(ids: number[], score: Map<number, number>) {
    const list = ids.map((id) => ({ id, score: score.get(id) ?? 0 })).sort((a, b) => b.score - a.score || a.id - b.id);
    let rank = 0;
    let prev: number | null = null;
    return list.map((r, i) => {
      if (r.score !== prev) {
        rank = i + 1;
        prev = r.score;
      }
      return { ...r, rank };
    });
  }

  /** Talabalarning faol kurslari (ko'rsatish uchun) */
  private async info(ids: number[]) {
    const studs = await this.db().student.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, full_name: true, photo: true,
        studentGroups: {
          where: { status: "active" },
          select: { groups: { select: { courses: { select: { name: true } } } } },
        },
      },
    });
    return new Map(
      studs.map((s) => [
        s.id,
        {
          full_name: s.full_name, photo: s.photo,
          courses: [...new Set(s.studentGroups.map((g) => g.groups.courses.name))],
        },
      ]),
    );
  }

  /** Oy g'oliblari: har bir kurs bo'yicha 1-o'rin (teng bo'lsa — hammasi). Kesh 10 daqiqa */
  async winners(branchId: number): Promise<Map<number, { month: string; course: string }[]>> {
    const key = `${branchId}`;
    const hit = this.winnersCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
    const data = new Map<number, { month: string; course: string }[]>();
    const thisMonth = tashkentDateKey(new Date()).slice(0, 7);
    const courses = await this.db().course.findMany({ where: { branch_id: branchId }, select: { id: true, name: true } });
    for (let m = BONUS_START.slice(0, 7); m < thisMonth; m = nextMonth(m)) {
      for (const c of courses) {
        const w = await this.courseWinners(branchId, c.id, m);
        for (const id of w) data.set(id, [...(data.get(id) ?? []), { month: m, course: c.name }]);
      }
    }
    this.winnersCache.set(key, { at: Date.now(), data });
    return data;
  }

  private async courseWinners(branchId: number, courseId: number, month: string) {
    const { ids, groupIds } = await this.members(branchId, "course", undefined, courseId);
    const r = this.range("month", month);
    const ranked = this.rank(ids, await this.scores(ids, groupIds, r.from, r.to));
    return ranked.filter((x) => x.rank === 1 && x.score > 0).map((x) => x.id);
  }

  private badgeList(list?: { month: string; course: string }[]) {
    return (list ?? []).map((w) => ({ ...w, label: `🏆 ${MONTHS[Number(w.month.slice(5, 7)) - 1]} g'olibi`, }));
  }

  /** Reyting jadvali */
  async rating(actor: Actor, q: { scope?: string; period?: string; group_id?: number; course_id?: number }) {
    const db = this.db();
    const branchId = await this.branchOf(actor);
    const scope = (["group", "course", "branch"].includes(q.scope ?? "") ? q.scope : "group") as Scope;
    const period = (["week", "month", "all"].includes(q.period ?? "") ? q.period : "month") as Period;

    // Tanlash uchun guruhlar: talaba — o'z guruhlari, ustoz — o'z guruhlari, admin — filial guruhlari
    let options: { id: number; name: string; course_id: number; course: string }[];
    const gSel = { id: true, name: true, course_id: true, courses: { select: { name: true } } } as const;
    if (actor.role === "STUDENT") {
      const sgs = await db.studentGroup.findMany({
        where: { student_id: actor.id, status: "active", groups: { status: "active" } },
        select: { groups: { select: gSel } },
      });
      options = sgs.map((s) => s.groups).map((g) => ({ id: g.id, name: g.name, course_id: g.course_id, course: g.courses.name }));
    } else {
      const groups = await db.group.findMany({
        where: {
          branch_id: branchId, status: "active",
          ...(actor.role === "TEACHER" ? { groupTeachers: { some: { teacher_id: actor.id, status: "active" } } } : {}),
        },
        select: gSel,
        orderBy: { name: "asc" },
      });
      options = groups.map((g) => ({ id: g.id, name: g.name, course_id: g.course_id, course: g.courses.name }));
    }
    const courses = [...new Map(options.map((o) => [o.course_id, { id: o.course_id, name: o.course }])).values()];
    if (actor.role !== "STUDENT" && actor.role !== "TEACHER") {
      const all = await db.course.findMany({ where: { branch_id: branchId, status: "active" }, select: { id: true, name: true } });
      for (const c of all) if (!courses.find((x) => x.id === c.id)) courses.push(c);
    }

    let groupId = q.group_id;
    let courseId = q.course_id;
    if (scope === "group") {
      if (!groupId || !options.find((o) => o.id === groupId)) groupId = options[0]?.id;
      if (!groupId) return { success: true, data: { scope, period, rows: [], me: null, total: 0, options, courses } };
    }
    if (scope === "course") {
      if (!courseId || !courses.find((c) => c.id === courseId)) courseId = courses[0]?.id;
      if (!courseId) return { success: true, data: { scope, period, rows: [], me: null, total: 0, options, courses } };
    }

    const r = this.range(period);
    const { ids, groupIds } = await this.members(branchId, scope, groupId, courseId);
    const ranked = this.rank(ids, await this.scores(ids, groupIds, r.from, r.to));
    const top = ranked.slice(0, 20);
    const meRow = actor.role === "STUDENT" ? ranked.find((x) => x.id === actor.id) : undefined;
    const infoIds = [...new Set([...top.map((t) => t.id), ...(meRow ? [meRow.id] : [])])];
    const info = await this.info(infoIds);
    const wins = await this.winners(branchId);
    const row = (x: { id: number; score: number; rank: number }) => ({
      rank: x.rank, student_id: x.id, score: x.score,
      full_name: info.get(x.id)?.full_name ?? "", photo: info.get(x.id)?.photo ?? null,
      courses: info.get(x.id)?.courses ?? [], badges: this.badgeList(wins.get(x.id)),
    });

    return {
      success: true,
      data: {
        scope, period, label: r.label, group_id: groupId ?? null, course_id: courseId ?? null,
        rows: top.map(row), me: meRow ? row(meRow) : null, total: ranked.length, options, courses,
      },
    };
  }

  /** "Oyning top-5 talabasi" (filial, joriy oy) — hamma rollar uchun */
  async top(actor: Actor, limit = 5) {
    const branchId = await this.branchOf(actor);
    const r = this.range("month");
    const { ids, groupIds } = await this.members(branchId, "branch");
    const ranked = this.rank(ids, await this.scores(ids, groupIds, r.from, r.to)).filter((x) => x.score > 0).slice(0, limit);
    const info = await this.info(ranked.map((x) => x.id));
    const wins = await this.winners(branchId);
    return {
      success: true,
      label: r.label,
      data: ranked.map((x) => ({
        rank: x.rank, student_id: x.id, score: x.score,
        full_name: info.get(x.id)?.full_name ?? "", photo: info.get(x.id)?.photo ?? null,
        courses: info.get(x.id)?.courses ?? [], badges: this.badgeList(wins.get(x.id)),
      })),
    };
  }

  /** Talabaning nishonlari (profil, bosh sahifa) */
  async badgesOf(studentId: number) {
    const s = await this.db().student.findUnique({ where: { id: studentId }, select: { branch_id: true } });
    if (!s) return [];
    return this.badgeList((await this.winners(s.branch_id)).get(studentId));
  }

  /** Talaba o'z guruhida hozir nechanchi o'rinda (bosh sahifa) */
  async myPlace(studentId: number) {
    const r = await this.rating({ id: studentId, role: "STUDENT" }, { scope: "group", period: "month" });
    const me = r.data.me;
    return me ? { rank: me.rank, total: r.data.total, score: me.score } : null;
  }

  /** O'tgan oy g'oliblari (admin dashboard) */
  async lastMonthWinners(actor: Actor) {
    const branchId = await this.branchOf(actor);
    const m = prevMonth(tashkentDateKey(new Date()).slice(0, 7));
    if (m < BONUS_START.slice(0, 7)) return { success: true, month: m, label: monthName(m), data: [] };
    const courses = await this.db().course.findMany({ where: { branch_id: branchId }, select: { id: true, name: true } });
    const r = this.range("month", m);
    const data: any[] = [];
    for (const c of courses) {
      const { ids, groupIds } = await this.members(branchId, "course", undefined, c.id);
      const sc = await this.scores(ids, groupIds, r.from, r.to);
      const w = this.rank(ids, sc).filter((x) => x.rank === 1 && x.score > 0);
      if (!w.length) continue;
      const info = await this.info(w.map((x) => x.id));
      for (const x of w) data.push({ course: c.name, student_id: x.id, full_name: info.get(x.id)?.full_name, score: x.score });
    }
    return { success: true, month: m, label: monthName(m), data };
  }

  /**
   * Har oy boshida (10:00 dan keyin) o'tgan oy natijalarini guruhlarning Telegram chatiga e'lon qiladi.
   * Har guruhga bir marta (TgNotification orqali).
   */
  async announceMonth() {
    if (!this.tg.enabled || process.env.RATING_ANNOUNCE === "false") return 0;
    const db = this.db();
    const m = prevMonth(tashkentDateKey(new Date()).slice(0, 7));
    if (m < BONUS_START.slice(0, 7)) return 0;
    const r = this.range("month", m);
    const groups = await db.group.findMany({
      where: { status: "active", tg_chat_id: { not: null } },
      select: { id: true, name: true, branch_id: true, tg_chat_id: true, course_id: true, courses: { select: { name: true } } },
    });
    let sent = 0;
    for (const g of groups) {
      const key = `rating:${g.id}:${m}`;
      const done = await db.tgNotification.findFirst({ where: { kind: "monthly_rating", key, ok: true } });
      if (done) continue;
      const fails = await db.tgNotification.count({ where: { kind: "monthly_rating", key, ok: false } });
      if (fails >= 3) continue; // chat ishlamayapti — har soatda urinmaymiz
      const { ids, groupIds } = await this.members(g.branch_id, "group", g.id);
      const top3 = this.rank(ids, await this.scores(ids, groupIds, r.from, r.to)).filter((x) => x.score > 0).slice(0, 3);
      if (!top3.length) continue;
      const info = await this.info(top3.map((x) => x.id));
      const champs = (await this.winners(g.branch_id));
      const medal = ["🥇", "🥈", "🥉"];
      const lines = top3.map(
        (x) => `${medal[x.rank - 1] ?? "🏅"} <b>${tgEscape(info.get(x.id)?.full_name ?? "")}</b> — ${x.score.toLocaleString("ru-RU")} ball`,
      );
      const courseChamp = [...champs.entries()]
        .filter(([, w]) => w.some((x) => x.month === m && x.course === g.courses.name))
        .map(([id]) => id);
      const champInfo = await this.info(courseChamp);
      const champText = courseChamp.length
        ? `\n\n🏆 <b>${tgEscape(g.courses.name)}</b> kursining ${MONTHS[Number(m.slice(5, 7)) - 1].toLowerCase()} oyi g'olibi: ` +
          courseChamp.map((id) => `<b>${tgEscape(champInfo.get(id)?.full_name ?? "")}</b>`).join(", ")
        : "";
      const html =
        `🎉 <b>${monthName(m)}</b> oyi natijalari\n<b>${tgEscape(g.name)}</b> guruhi\n\n${lines.join("\n")}${champText}\n\n` +
        `Barchaga rahmat! Darslarga qatnashib, bonus so'm yig'ishda davom eting 💪`;
      try {
        await this.tg.sendMessage(g.tg_chat_id!, html);
        await db.tgNotification.create({
          data: { branch_id: g.branch_id, student_id: top3[0].id, kind: "monthly_rating", key, chat_id: g.tg_chat_id!, ok: true },
        });
        sent++;
      } catch (e: any) {
        this.logger.warn(`Reyting e'loni yuborilmadi (guruh ${g.id}): ${e?.message ?? e}`);
        await db.tgNotification.create({
          data: {
            branch_id: g.branch_id, student_id: top3[0].id, kind: "monthly_rating", key,
            chat_id: g.tg_chat_id!, ok: false, error: String(e?.message ?? e).slice(0, 300),
          },
        });
      }
    }
    return sent;
  }
}
