import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";

export type TgChat = { id: string; title: string; type: string };

/**
 * Telegram Bot API (bitta bot butun tizim uchun).
 * .env: TELEGRAM_BOT_TOKEN=123:ABC  (ixtiyoriy TELEGRAM_API_URL, sinov uchun)
 * Token bo'lmasa hech narsa yuborilmaydi (enabled = false).
 */
@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private username: string | null = null;

  constructor(private prisma: PrismaService) {}

  get enabled() {
    return !!process.env.TELEGRAM_BOT_TOKEN;
  }

  private async call<T = any>(method: string, body: Record<string, unknown>, timeoutMs = 8000): Promise<T> {
    const base = process.env.TELEGRAM_API_URL || "https://api.telegram.org";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const data: any = await res.json().catch(() => ({}));
      if (!data.ok) throw new Error(data.description || `Telegram HTTP ${res.status}`);
      return data.result as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async sendMessage(chatId: string, html: string, replyMarkup?: Record<string, unknown>): Promise<number> {
    const msg = await this.call<{ message_id: number }>("sendMessage", {
      chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    return msg.message_id;
  }

  /** Long polling: yangi xabarlar (bot doim tinglab turadi, TelegramBotService) */
  async getUpdates(offset: number, timeoutSec: number): Promise<any[]> {
    return this.call<any[]>(
      "getUpdates",
      { offset, timeout: timeoutSec, allowed_updates: ["message", "my_chat_member"] },
      (timeoutSec + 10) * 1000,
    );
  }

  /** Xabarni tahrirlash. "o'zgarmagan" holat xato emas */
  async editMessage(chatId: string, messageId: number, html: string): Promise<void> {
    try {
      await this.call("editMessageText", {
        chat_id: chatId, message_id: messageId, text: html, parse_mode: "HTML", disable_web_page_preview: true,
      });
    } catch (e: any) {
      if (String(e?.message).includes("message is not modified")) return;
      throw e;
    }
  }

  /** Bot nomi (masalan uquv_markaz_770_bot), yo'riqnoma uchun. Bir marta so'raladi */
  async botUsername(): Promise<string | null> {
    if (this.username) return this.username;
    try {
      const me = await this.call<{ username?: string }>("getMe", {});
      this.username = me.username ?? null;
    } catch (e) {
      this.log(e, "getMe");
    }
    return this.username;
  }

  /**
   * Bot qo'shilgan guruh chatlari. Bot doim tinglab turadi va ularni TgChat jadvaliga yozadi
   * (getUpdates ni bu yerda chaqirib bo'lmaydi: u bot tinglovi bilan to'qnashadi).
   */
  async recentChats(): Promise<TgChat[]> {
    const rows = await this.prisma.$raw().tgChat.findMany({
      where: { active: true },
      orderBy: { update_at: "desc" },
    });
    return rows.map((r) => ({ id: r.id, title: r.title, type: r.type }));
  }

  log(error: unknown, context: string) {
    this.logger.warn(`${context}: ${(error as any)?.message ?? error}`);
  }
}

/** HTML uchun xavfsiz matn */
export const tgEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
