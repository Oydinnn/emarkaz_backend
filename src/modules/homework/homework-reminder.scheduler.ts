import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { TelegramService, tgEscape } from "src/common/telegram/telegram.service";
import { tashkentNow } from "src/common/utils/lesson-time";
import { LEGACY_HOURS, plainText } from "./deadline";

const HOUR = 3600_000;
const QUIET_FROM = 22 * 60; // 22:00 dan
const QUIET_TO = 8 * 60; // 08:00 gacha yubormaydi
const EVENING = 21 * 60; // tungi eslatmalar 21:00 da oldinroq yuboriladi
const KIND = "HW_REMIND";

/** Toshkent vaqti: "bugun 18:00" / "ertaga 09:00" / "27.12 18:00" */
function whenText(deadline: Date, now: Date): string {
  const t = tashkentNow(deadline);
  const n = tashkentNow(now);
  const hm = `${String(Math.floor(t.minutes / 60)).padStart(2, "0")}:${String(t.minutes % 60).padStart(2, "0")}`;
  if (t.dateKey === n.dateKey) return `bugun ${hm}`;
  const tomorrow = new Date(new Date(`${n.dateKey}T00:00:00Z`).getTime() + 24 * HOUR).toISOString().slice(0, 10);
  if (t.dateKey === tomorrow) return `ertaga ${hm}`;
  return `${t.dateKey.slice(8, 10)}.${t.dateKey.slice(5, 7)} ${hm}`;
}

function leftText(deadline: Date, now: Date): string {
  const min = Math.max(1, Math.round((deadline.getTime() - now.getTime()) / 60_000));
  if (min < 60) return `${min} daqiqa qoldi`;
  const h = Math.floor(min / 60);
  return `${h} soat${min % 60 >= 30 ? " 30 daqiqa" : ""} qoldi`;
}

/**
 * Uyga vazifa eslatmasi: muddatiga 3 soat qolganda guruhning Telegram chatiga bir marta —
 * hali topshirmaganlar ismi bilan. 22:00–08:00 da yubormaydi: tungi/erta tonggi muddatlar uchun 21:00 da.
 * Qayta yuborilmaydi (TgNotification, kalit muddat bilan: muddat o'zgarsa — yangi eslatma).
 * .env: TELEGRAM_REMINDERS=false bo'lsa o'chadi.
 */
@Injectable()
export class HomeworkReminderScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(HomeworkReminderScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private prisma: PrismaService, private tg: TelegramService) {}

  onApplicationBootstrap() {
    if (!this.tg.enabled || process.env.TELEGRAM_REMINDERS === "false") return;
    this.timer = setInterval(() => void this.tick(), 5 * 60_000);
    setTimeout(() => void this.tick(), 45_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.run(new Date());
      if (sent) this.logger.log(`Uyga vazifa eslatmasi: ${sent} ta guruhga yuborildi`);
    } catch (e: any) {
      this.logger.error(`Uyga vazifa eslatmasi xatosi: ${e?.message ?? e}`);
    } finally {
      this.running = false;
    }
  }

  /** Bir marta tekshiradi va yuboradi. Qaytaradi: yuborilgan xabarlar soni */
  async run(now: Date): Promise<number> {
    const t = tashkentNow(now);
    if (t.minutes >= QUIET_FROM || t.minutes < QUIET_TO) return 0;

    // Oyna: 3 soat ichida tugaydiganlar; 21:00 dan keyin — ertaga 11:00 gacha tugaydiganlar ham
    // (ularning "3 soat oldin" vaqti tunga to'g'ri keladi)
    let until = new Date(now.getTime() + 3 * HOUR);
    if (t.minutes >= EVENING) {
      const tomorrow = new Date(new Date(`${t.dateKey}T00:00:00Z`).getTime() + 24 * HOUR).toISOString().slice(0, 10);
      const morning = new Date(`${tomorrow}T11:00:00+05:00`);
      if (morning > until) until = morning;
    }
    const legacy = LEGACY_HOURS * HOUR;
    const db = this.prisma.$raw();

    const homeworks = await db.homework.findMany({
      where: {
        OR: [
          { deadline: { gt: now, lte: until } },
          { deadline: null, created_at: { gt: new Date(now.getTime() - legacy), lte: new Date(until.getTime() - legacy) } },
        ],
        groups: { status: "active", tg_chat_id: { not: null } },
      },
      select: {
        id: true, title: true, deadline: true, created_at: true,
        groups: { select: { id: true, name: true, branch_id: true, tg_chat_id: true } },
        homeworkAnswerStudents: { select: { student_id: true } },
      },
    });

    let sent = 0;
    for (const hw of homeworks) {
      const g = hw.groups;
      const deadline = hw.deadline ?? new Date(hw.created_at.getTime() + legacy);
      const key = `hw:${hw.id}:${deadline.toISOString()}`;
      const done = await db.tgNotification.findFirst({ where: { kind: KIND, key, ok: true }, select: { id: true } });
      if (done) continue;
      const fails = await db.tgNotification.count({ where: { kind: KIND, key, ok: false } });
      if (fails >= 3) continue;

      // Vazifa berilganda guruhda bo'lgan faol o'quvchilar; javob yuborganlar chiqariladi
      const answered = new Set(hw.homeworkAnswerStudents.map((a) => a.student_id));
      const members = await db.studentGroup.findMany({
        where: {
          group_id: g.id, status: "active", created_at: { lte: hw.created_at },
          students: { status: "active" },
        },
        select: { students: { select: { id: true, full_name: true } } },
        orderBy: { students: { full_name: "asc" } },
      });
      const missing = members.map((m) => m.students).filter((s) => !answered.has(s.id));
      if (!missing.length) continue;

      const text = [
        `📝 <b>Uyga vazifa eslatmasi</b>`,
        `"${tgEscape(g.name)}" guruhi`,
        ``,
        `Vazifa: ${tgEscape(plainText(hw.title, 120))}`,
        `⏰ Muddat: <b>${whenText(deadline, now)}</b> (${leftText(deadline, now)})`,
        ``,
        `Hali topshirmaganlar:`,
        ...missing.map((s, i) => `${i + 1}. ${tgEscape(s.full_name)}`),
        ``,
        `Muddatdan keyin topshirilgan javob bahosi 10% kamayadi.`,
        `Hurmat bilan, 770 o'quv markazi 🌸!`,
      ].join("\n");

      try {
        await this.tg.sendMessage(g.tg_chat_id!, text);
        await db.tgNotification.create({
          data: { branch_id: g.branch_id, student_id: missing[0].id, kind: KIND, key, chat_id: g.tg_chat_id!, ok: true },
        });
        sent++;
      } catch (e: any) {
        await db.tgNotification.create({
          data: {
            branch_id: g.branch_id, student_id: missing[0].id, kind: KIND, key, chat_id: g.tg_chat_id!,
            ok: false, error: String(e?.message ?? e).slice(0, 300),
          },
        });
      }
    }
    return sent;
  }
}
