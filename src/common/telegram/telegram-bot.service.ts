import {
  BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy,
} from "@nestjs/common";
import { createHmac, timingSafeEqual } from "crypto";
import { TgContactRole } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { TelegramService, tgEscape } from "./telegram.service";

const ROLE_LETTER: Record<TgContactRole, string> = { STUDENT: "s", PARENT: "p", PARENT2: "q" };
const LETTER_ROLE: Record<string, TgContactRole> = { s: "STUDENT", p: "PARENT", q: "PARENT2" };
const RELATION_LABEL: Record<string, string> = {
  father: "otasi", mother: "onasi", guardian: "vasiysi", other: "yaqini",
};

type StudentRow = {
  id: number; branch_id: number; full_name: string;
  phone: string; telegram: string | null;
  parent_full_name: string | null; parent_phone: string | null; parent_relation: string | null; parent_telegram: string | null;
  parent2_full_name: string | null; parent2_phone: string | null; parent2_relation: string | null; parent2_telegram: string | null;
};

const STUDENT_SELECT = {
  id: true, branch_id: true, full_name: true, phone: true, telegram: true,
  parent_full_name: true, parent_phone: true, parent_relation: true, parent_telegram: true,
  parent2_full_name: true, parent2_phone: true, parent2_relation: true, parent2_telegram: true,
} as const;

/** Telefonning oxirgi 9 raqami (998 va + belgisiz): +998 90 123-45-67 -> 901234567 */
export const phoneKey = (p?: string | null) => {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : null;
};
const userKey = (u?: string | null) =>
  (u ?? "").replace(/^(?:https?:\/\/t\.me\/|@)/i, "").trim().toLowerCase() || null;

const CONTACT_KEYBOARD = {
  keyboard: [[{ text: "📱 Raqamni yuborish", request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};
const REMOVE_KEYBOARD = { remove_keyboard: true };

/**
 * Bot tinglovchisi (long polling) va talaba/ota-onani botga ulash.
 * Ulash 3 yo'l bilan:
 *  1) admin bergan havola: t.me/<bot>?start=<kod> (kod talaba + rolga imzolangan);
 *  2) /start: Telegram username formadagi username bilan mos kelsa;
 *  3) "📱 Raqamni yuborish": telefon formadagi raqam bilan mos kelsa (faqat o'z raqami).
 * .env: TELEGRAM_POLLING=false bo'lsa tinglamaydi (masalan ikkinchi server nusxasida).
 */
@Injectable()
export class TelegramBotService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelegramBotService.name);
  private stopped = false;
  private offset = 0;

  constructor(private prisma: PrismaService, private tg: TelegramService) {}

  onApplicationBootstrap() {
    if (!this.tg.enabled || process.env.TELEGRAM_POLLING === "false") return;
    void this.loop();
  }

  onModuleDestroy() {
    this.stopped = true;
  }

  private async loop() {
    this.logger.log("Telegram bot tinglashni boshladi");
    while (!this.stopped) {
      try {
        const updates = await this.tg.getUpdates(this.offset, 25);
        for (const u of updates) {
          this.offset = u.update_id + 1;
          try {
            await this.handle(u);
          } catch (e) {
            this.tg.log(e, `update ${u.update_id}`);
          }
        }
      } catch (e) {
        if (this.stopped) break;
        this.tg.log(e, "getUpdates");
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  // ───────── Kelgan xabarlar ─────────

  private async handle(u: any) {
    const db = this.prisma.$raw();
    const member = u.my_chat_member;
    const msg = u.message;
    const chat = member?.chat ?? msg?.chat;
    if (!chat) return;
    const chatId = String(chat.id);

    // Guruh chatlari: "Chatlarni topish" uchun yozib boriladi
    if (["group", "supergroup"].includes(chat.type)) {
      const left = member && ["left", "kicked"].includes(member.new_chat_member?.status);
      await db.tgChat.upsert({
        where: { id: chatId },
        create: { id: chatId, title: chat.title ?? chatId, type: chat.type, active: !left },
        update: { title: chat.title ?? chatId, type: chat.type, active: !left, update_at: new Date() },
      });
      return;
    }
    if (chat.type !== "private") return;

    // Foydalanuvchi botni bloklasa: ulanishlar o'chiriladi
    if (member) {
      if (member.new_chat_member?.status === "kicked") {
        await db.tgContact.deleteMany({ where: { chat_id: chatId } });
      }
      return;
    }
    if (!msg) return;
    const from = msg.from ?? {};

    if (msg.contact) {
      if (String(msg.contact.user_id) !== String(from.id)) {
        await this.reply(chatId, "Iltimos, pastdagi tugma orqali <b>o'zingizning</b> raqamingizni yuboring.", CONTACT_KEYBOARD);
        return;
      }
      const linked = await this.linkByPhone(chatId, from.username, msg.contact.phone_number);
      if (linked.length) await this.replyLinked(chatId, linked);
      else {
        await this.reply(
          chatId,
          "Kechirasiz, bu raqam o'quv markazimiz ro'yxatida topilmadi. 🙏\n" +
            "Iltimos, administratorga murojaat qiling: u sizga ulanish havolasini yuboradi.",
          REMOVE_KEYBOARD,
        );
      }
      return;
    }

    const text: string = (msg.text ?? "").trim();
    if (text.startsWith("/start")) {
      const code = text.split(/\s+/)[1];
      if (code) {
        const linked = await this.linkByCode(chatId, from.username, code);
        if (linked.length) {
          await this.replyLinked(chatId, linked);
          return;
        }
        await this.reply(chatId, "Havola eskirgan yoki noto'g'ri. Iltimos, administratordan yangisini so'rang.");
        return;
      }
      const linked = await this.linkByUsername(chatId, from.username);
      if (linked.length) {
        await this.replyLinked(chatId, linked);
        return;
      }
    }

    const mine = await db.tgContact.count({ where: { chat_id: chatId } });
    if (mine) {
      await this.reply(chatId, "Siz ulangansiz ✅ To'lov va eslatmalar shu yerga keladi.");
      return;
    }
    await this.reply(
      chatId,
      "Assalomu alaykum! 😊 O'quv markazimiz botiga xush kelibsiz.\n" +
        "To'lov va eslatmalarni olish uchun pastdagi tugma orqali telefon raqamingizni yuboring.",
      CONTACT_KEYBOARD,
    );
  }

  private async reply(chatId: string, html: string, markup?: Record<string, unknown>) {
    try {
      await this.tg.sendMessage(chatId, html, markup);
    } catch (e) {
      this.tg.log(e, `reply ${chatId}`);
    }
  }

  private async replyLinked(chatId: string, linked: { student: string; who: string }[]) {
    const lines = linked.map((l) => `• <b>${tgEscape(l.student)}</b> (${l.who})`).join("\n");
    await this.reply(
      chatId,
      `✅ Muvaffaqiyatli ulandingiz!\n${lines}\n\nEndi to'lovlar va eslatmalar shu yerga keladi. Rahmat! 😊`,
      REMOVE_KEYBOARD,
    );
  }

  // ───────── Ulash ─────────

  private who(s: StudentRow, role: TgContactRole) {
    if (role === "STUDENT") return "o'quvchining o'zi";
    const rel = role === "PARENT" ? s.parent_relation : s.parent2_relation;
    return rel && RELATION_LABEL[rel] ? `o'quvchining ${RELATION_LABEL[rel]}` : "o'quvchining ota-onasi";
  }

  private async save(chatId: string, username: string | undefined, s: StudentRow, role: TgContactRole) {
    await this.prisma.$raw().tgContact.upsert({
      where: { student_id_role: { student_id: s.id, role } },
      create: { branch_id: s.branch_id, student_id: s.id, role, chat_id: chatId, tg_username: username ?? null },
      update: { chat_id: chatId, tg_username: username ?? null, linked_at: new Date() },
    });
    return { student: s.full_name, who: this.who(s, role) };
  }

  private activeStudents(where: Record<string, unknown>) {
    return this.prisma.$raw().student.findMany({
      where: { ...where, status: { in: ["active", "freeze"] } },
      select: STUDENT_SELECT,
    }) as Promise<StudentRow[]>;
  }

  private async linkByCode(chatId: string, username: string | undefined, code: string) {
    const parsed = this.parseCode(code);
    if (!parsed) return [];
    const [s] = await this.activeStudents({ id: parsed.studentId });
    if (!s) return [];
    return [await this.save(chatId, username, s, parsed.role)];
  }

  private async linkByUsername(chatId: string, username: string | undefined) {
    const key = userKey(username);
    if (!key) return [];
    const students = await this.activeStudents({
      OR: (["telegram", "parent_telegram", "parent2_telegram"] as const).map((f) => ({
        [f]: { equals: key, mode: "insensitive" },
      })),
    });
    const out: { student: string; who: string }[] = [];
    for (const s of students) {
      if (userKey(s.telegram) === key) out.push(await this.save(chatId, username, s, "STUDENT"));
      if (userKey(s.parent_telegram) === key) out.push(await this.save(chatId, username, s, "PARENT"));
      if (userKey(s.parent2_telegram) === key) out.push(await this.save(chatId, username, s, "PARENT2"));
    }
    return out;
  }

  private async linkByPhone(chatId: string, username: string | undefined, phone: string) {
    const key = phoneKey(phone);
    if (!key) return [];
    // Raqamlar har xil yozilgan bo'lishi mumkin: avval oxirgi 4 raqam bo'yicha, keyin aniq tekshiruv
    const tail = key.slice(-4);
    const students = await this.activeStudents({
      OR: (["phone", "parent_phone", "parent2_phone"] as const).map((f) => ({ [f]: { contains: tail } })),
    });
    const out: { student: string; who: string }[] = [];
    for (const s of students) {
      if (phoneKey(s.phone) === key) out.push(await this.save(chatId, username, s, "STUDENT"));
      if (phoneKey(s.parent_phone) === key) out.push(await this.save(chatId, username, s, "PARENT"));
      if (phoneKey(s.parent2_phone) === key) out.push(await this.save(chatId, username, s, "PARENT2"));
    }
    return out;
  }

  // ───────── Havola kodi (imzolangan) ─────────

  private sign(studentId: number, letter: string) {
    const secret = process.env.JWT_SECRET || "tg";
    return createHmac("sha256", secret).update(`tg-link:${studentId}:${letter}`).digest("base64url").slice(0, 16);
  }

  makeCode(studentId: number, role: TgContactRole) {
    const letter = ROLE_LETTER[role];
    return `${studentId}-${letter}-${this.sign(studentId, letter)}`;
  }

  private parseCode(code: string): { studentId: number; role: TgContactRole } | null {
    const m = /^(\d+)-([spq])-([A-Za-z0-9_-]{16})$/.exec(code);
    if (!m) return null;
    const studentId = Number(m[1]);
    const expected = Buffer.from(this.sign(studentId, m[2]));
    const got = Buffer.from(m[3]);
    if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
    return { studentId, role: LETTER_ROLE[m[2]] };
  }

  // ───────── Admin uchun ─────────

  /** Talaba oynasi: kim ulangan, kim ulanmagan va ulash havolalari */
  async studentContacts(studentId: number) {
    const s = (await this.prisma.student.findUnique({
      where: { id: studentId },
      select: STUDENT_SELECT,
    })) as StudentRow | null;
    if (!s) throw new NotFoundException("Talaba topilmadi");
    const contacts = await this.prisma.tgContact.findMany({ where: { student_id: studentId } });
    const bot = this.tg.enabled ? await this.tg.botUsername() : null;

    const roles: { role: TgContactRole; name: string | null; phone: string | null; telegram: string | null }[] = [
      { role: "STUDENT", name: s.full_name, phone: s.phone, telegram: s.telegram },
      { role: "PARENT", name: s.parent_full_name, phone: s.parent_phone, telegram: s.parent_telegram },
    ];
    if (s.parent2_full_name || s.parent2_phone || s.parent2_telegram || contacts.some((c) => c.role === "PARENT2")) {
      roles.push({ role: "PARENT2", name: s.parent2_full_name, phone: s.parent2_phone, telegram: s.parent2_telegram });
    }

    return {
      success: true,
      data: {
        enabled: this.tg.enabled,
        bot_username: bot,
        contacts: roles.map((r) => {
          const c = contacts.find((x) => x.role === r.role);
          return {
            ...r,
            who: this.who(s, r.role),
            linked: !!c,
            tg_username: c?.tg_username ?? null,
            linked_at: c?.linked_at ?? null,
            link: bot ? `https://t.me/${bot}?start=${this.makeCode(s.id, r.role)}` : null,
          };
        }),
      },
    };
  }

  async unlink(studentId: number, role: string) {
    if (!(role in ROLE_LETTER)) throw new BadRequestException("Noto'g'ri rol");
    const s = await this.prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!s) throw new NotFoundException("Talaba topilmadi");
    await this.prisma.tgContact.deleteMany({ where: { student_id: studentId, role: role as TgContactRole } });
    return { success: true, message: "Telegram uzildi" };
  }
}
