import { Injectable } from "@nestjs/common";
import { TgContactRole } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { TelegramService, tgEscape } from "./telegram.service";

const MONTHS_UZ = [
  "Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun",
  "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr",
];

/** "2026-12" -> "Dekabr 2026", "P0002" -> "2-paket" */
export const periodLabel = (key: string) => {
  if (key.startsWith("P")) return `${Number(key.slice(1))}-paket`;
  const [y, m] = key.split("-").map(Number);
  return `${MONTHS_UZ[m - 1]} ${y}`;
};

/** 500000 -> "500 000 so'm" */
export const money = (n: number) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} so'm`;

export type SendResult = { contacts: number; sent: number; skipped: number; failed: number };

/**
 * Talaba va ota-onasiga (botga ulanganlarga) xabar yuborish.
 * Har bir yuborilgan xabar TgNotification ga yoziladi: bir eslatma ikki marta ketmasligi uchun.
 */
@Injectable()
export class TelegramNotifyService {
  constructor(private prisma: PrismaService, private tg: TelegramService) {}

  /** Ulangan kontaktlar soni (talaba bo'yicha) */
  async linkedStudentIds(studentIds: number[]): Promise<Set<number>> {
    if (!studentIds.length) return new Set();
    const rows = await this.prisma.$raw().tgContact.findMany({
      where: { student_id: { in: studentIds } },
      select: { student_id: true },
    });
    return new Set(rows.map((r) => r.student_id));
  }

  private greeting(role: TgContactRole, s: { full_name: string; parent_full_name: string | null; parent2_full_name: string | null }) {
    if (role === "STUDENT") return `Assalomu alaykum, ${tgEscape(s.full_name)}!`;
    const name = role === "PARENT" ? s.parent_full_name : s.parent2_full_name;
    return name ? `Assalomu alaykum, hurmatli ${tgEscape(name)}!` : "Assalomu alaykum, hurmatli ota-ona!";
  }

  /**
   * build(greeting, role) -> HTML matn. onlyOnce = true bo'lsa, shu (kind, key) avval
   * muvaffaqiyatli yuborilgan chatga qayta yuborilmaydi.
   */
  async sendToStudent(
    studentId: number,
    kind: string,
    key: string,
    build: (greeting: string, role: TgContactRole) => string,
    onlyOnce = false,
  ): Promise<SendResult> {
    const res: SendResult = { contacts: 0, sent: 0, skipped: 0, failed: 0 };
    if (!this.tg.enabled) return res;
    const db = this.prisma.$raw();
    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, branch_id: true, full_name: true, parent_full_name: true, parent2_full_name: true },
    });
    if (!student) return res;
    const contacts = await db.tgContact.findMany({ where: { student_id: studentId }, orderBy: { role: "asc" } });
    res.contacts = contacts.length;

    // Bir odam (bitta chat) ikki rolda bo'lsa (masalan ota ham, talaba ham) bitta xabar yetarli
    const seen = new Set<string>();
    for (const c of contacts) {
      if (seen.has(c.chat_id)) continue;
      seen.add(c.chat_id);
      if (onlyOnce) {
        const was = await db.tgNotification.count({
          where: { student_id: studentId, kind, key, chat_id: c.chat_id, ok: true },
        });
        if (was) {
          res.skipped++;
          continue;
        }
      }
      let ok = true;
      let error: string | null = null;
      try {
        await this.tg.sendMessage(c.chat_id, build(this.greeting(c.role, student), c.role));
        res.sent++;
      } catch (e: any) {
        ok = false;
        error = String(e?.message ?? e).slice(0, 300);
        res.failed++;
        this.tg.log(e, `notify ${kind} student ${studentId}`);
      }
      await db.tgNotification.create({
        data: { branch_id: student.branch_id, student_id: studentId, kind, key, chat_id: c.chat_id, ok, error },
      });
    }
    return res;
  }
}
