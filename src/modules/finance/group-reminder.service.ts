import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import { TelegramService, tgEscape } from "src/common/telegram/telegram.service";
import { money } from "src/common/telegram/telegram-notify.service";
import { FinanceService } from "./finance.service";

type Actor = { id: number; role: string };

const MONTHS = [
  "Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun",
  "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr",
];
const monthName = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1];
const monthOf = (d: Date) => tashkentDateKey(d).slice(0, 7);
const nextMonthOf = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};

/** Qarzdorlar ro'yxati qayta-qayta hisoblanmasligi uchun (filial bo'yicha, 60 soniya) */
const CACHE_MS = 60_000;

@Injectable()
export class GroupReminderService {
  private cache = new Map<number, { at: number; data: any[] }>();

  constructor(
    private prisma: PrismaService,
    private finance: FinanceService,
    private tg: TelegramService,
  ) {}

  private async loadGroup(groupId: number) {
    const g = await this.prisma.$raw().group.findFirst({
      where: { id: groupId, branch_id: currentBranchId() },
      select: {
        id: true, name: true, branch_id: true, tg_chat_id: true, tg_chat_title: true, start_date: true,
        courses: { select: { name: true, billing_type: true } },
      },
    });
    if (!g) throw new NotFoundException("Guruh topilmadi");
    return g;
  }

  /** Guruh bo'yicha: kim qancha to'lashi kerak (aniq qolgan summa; arxivdagilar kirmaydi) */
  private async items(groupId: number, month: string, billing: string) {
    if (billing === "PACKAGE") {
      const rows = (await this.finance.getPackages(groupId)).data;
      return rows
        .filter((r: any) => !r.archived && r.debt > 0)
        .map((r: any) => ({ student_id: r.student.id, full_name: r.student.full_name, amount: r.debt }));
    }
    const rows = (await this.finance.getCharges(groupId, month)).data;
    return rows
      .filter((r: any) => !r.archived && r.debt > 0)
      .map((r: any) => ({ student_id: r.student.id, full_name: r.student.full_name, amount: r.debt }));
  }

  private text(group: { name: string }, billing: string, month: string, items: { full_name: string; amount: number }[]) {
    const pkg = billing === "PACKAGE";
    const oy = monthName(month);
    const list = items.map((it, i) => `${i + 1}. ${tgEscape(it.full_name)}: <b>${money(it.amount)}</b>`);
    return [
      pkg ? "📚 <b>Paket to'lovi haqida eslatma</b>" : `📚 <b>${oy} oyi to'lovi haqida eslatma</b>`,
      `"${tgEscape(group.name)}" guruhi`,
      "",
      pkg
        ? "Hurmatli ota-onalar! Quyidagi o'quvchilarimizning paket to'lovi hali kelib tushmagan:"
        : `Hurmatli ota-onalar! Quyidagi o'quvchilarimizning ${oy.toLowerCase()} oyi to'lovi hali kelib tushmagan:`,
      "",
      ...list,
      "",
      "💳 To'lovni naqd yoki karta orqali qabul qilamiz.",
      "Hurmat bilan, 770 o'quv markazi 🌸!",
    ].join("\n");
  }

  private sentKey(groupId: number, period: string) {
    return `grouppay:${groupId}:${period}`;
  }

  /** Oldindan ko'rish: ro'yxat, matn, oxirgi yuborilgan vaqt */
  async preview(groupId: number, month?: string) {
    const g = await this.loadGroup(groupId);
    const billing = g.courses.billing_type;
    const m = month && /^\d{4}-\d{2}$/.test(month) ? month : monthOf(new Date());
    const items = await this.items(groupId, m, billing);
    const period = billing === "PACKAGE" ? "PKG" : m;
    const last = await this.prisma.$raw().tgNotification.findFirst({
      where: { kind: "GROUP_PAY", key: { startsWith: `${this.sentKey(groupId, period)}:` }, ok: true },
      orderBy: { id: "desc" },
      select: { created_at: true },
    });
    return {
      success: true,
      data: {
        group: { id: g.id, name: g.name, course: g.courses.name, billing_type: billing },
        month: m,
        tg_connected: !!g.tg_chat_id,
        tg_chat_title: g.tg_chat_title,
        tg_enabled: this.tg.enabled,
        items,
        text: items.length ? this.text(g, billing, m, items) : null,
        last_sent_at: last?.created_at ?? null,
      },
    };
  }

  /** Admin tanlagan o'quvchilar bo'yicha guruh chatiga yuborish (summalar qayta hisoblanadi) */
  async send(groupId: number, month: string | undefined, studentIds: number[], actor: Actor) {
    const g = await this.loadGroup(groupId);
    if (!this.tg.enabled) throw new BadRequestException("Telegram bot sozlanmagan");
    if (!g.tg_chat_id) throw new BadRequestException("Avval guruhga Telegram chatni ulang");
    const billing = g.courses.billing_type;
    const m = month && /^\d{4}-\d{2}$/.test(month) ? month : monthOf(new Date());
    const chosen = new Set(studentIds);
    const items = (await this.items(groupId, m, billing)).filter((it) => chosen.has(it.student_id));
    if (!items.length) throw new BadRequestException("Yuborish uchun o'quvchi tanlanmagan yoki hamma to'lagan");

    const text = this.text(g, billing, m, items);
    const period = billing === "PACKAGE" ? "PKG" : m;
    const key = `${this.sentKey(groupId, period)}:${Date.now()}`;
    const db = this.prisma.$raw();
    try {
      await this.tg.sendMessage(g.tg_chat_id, text);
    } catch (e: any) {
      await db.tgNotification.create({
        data: {
          branch_id: g.branch_id, student_id: items[0].student_id, kind: "GROUP_PAY", key,
          chat_id: g.tg_chat_id, ok: false, error: String(e?.message ?? e).slice(0, 300),
        },
      });
      throw new BadRequestException("Telegramga yuborib bo'lmadi. Bot guruhda adminmi? Keyinroq qayta urinib ko'ring");
    }
    await db.$transaction([
      db.tgNotification.create({
        data: { branch_id: g.branch_id, student_id: items[0].student_id, kind: "GROUP_PAY", key, chat_id: g.tg_chat_id, ok: true },
      }),
      db.auditLog.create({
        data: {
          branch_id: g.branch_id, actor_id: actor.id, actor_role: actor.role, action: "group.pay_reminder",
          entity: "Group", entity_id: g.id,
          after: { period, students: items.map((i) => ({ id: i.student_id, amount: i.amount })) },
        },
      }),
    ]);
    return { success: true, message: `Guruhga yuborildi: ${items.length} ta o'quvchi` };
  }

  /** Bosh sahifa: hamma guruhlar bo'yicha to'lov kutilayotganlar (To'lovlar va Hisobot bilan bir xil hisob) */
  async debtors() {
    const branchId = currentBranchId();
    const hit = this.cache.get(branchId);
    if (hit && Date.now() - hit.at < CACHE_MS) return { success: true, data: hit.data };

    const db = this.prisma.$raw();
    const groups = await db.group.findMany({
      where: { branch_id: branchId, status: "active" },
      select: { id: true, name: true, start_date: true, courses: { select: { name: true, billing_type: true } } },
      orderBy: { name: "asc" },
    });
    const thisMonth = monthOf(new Date());
    const out: any[] = [];
    for (const g of groups) {
      const base = { group: { id: g.id, name: g.name }, course: g.courses.name };
      if (g.courses.billing_type === "PACKAGE") {
        const rows = (await this.finance.getPackages(g.id)).data;
        for (const r of rows) {
          if (r.archived) continue;
          const owed = r.packages.filter((p: any) => p.debt > 0);
          if (owed.length) {
            out.push({
              ...base, student: r.student, billing_type: "PACKAGE",
              periods: owed.map((p: any) => p.key), amount: owed.reduce((s: number, p: any) => s + p.debt, 0),
              status: "overdue", tg_linked: r.tg_linked,
            });
          } else if (r.current_started && r.current_left <= 1) {
            out.push({
              ...base, student: r.student, billing_type: "PACKAGE",
              periods: [`P${String(r.current_no + 1).padStart(4, "0")}`], amount: 0,
              status: "soon", left: r.current_left, tg_linked: r.tg_linked,
            });
          }
        }
        continue;
      }
      // Oylik: guruh boshidan joriy oygacha (ko'pi bilan 12 oy)
      let m = monthOf(g.start_date);
      const [ty, tm] = thisMonth.split("-").map(Number);
      const cap = `${tm === 12 ? ty : ty - 1}-${String(tm === 12 ? 1 : tm + 1).padStart(2, "0")}`;
      if (m < cap) m = cap;
      const per = new Map<number, any>();
      for (let guard = 0; m <= thisMonth && guard < 13; guard++) {
        const rows = (await this.finance.getCharges(g.id, m)).data;
        for (const r of rows) {
          if (r.archived || r.debt <= 0) continue;
          const row = per.get(r.student.id) ?? {
            ...base, student: r.student, billing_type: "MONTHLY", periods: [], amount: 0, status: "current",
            tg_linked: r.tg_linked,
          };
          row.periods.push(m);
          row.amount += r.debt;
          if (m < thisMonth) row.status = "overdue";
          per.set(r.student.id, row);
        }
        m = nextMonthOf(m);
      }
      out.push(...per.values());
    }
    const order = { overdue: 0, current: 1, soon: 2 } as Record<string, number>;
    out.sort((a, b) => order[a.status] - order[b.status] || b.amount - a.amount);
    this.cache.set(branchId, { at: Date.now(), data: out });
    return { success: true, data: out };
  }
}
