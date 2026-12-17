import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { TelegramService } from "src/common/telegram/telegram.service";
import { tashkentNow } from "src/common/utils/lesson-time";
import { FinanceService } from "./finance.service";

const START = 10 * 60; // 10:00 dan
const END = 20 * 60; // 20:00 gacha (server kechqurun yoqilsa, tunda yubormaydi)

/**
 * Har daqiqada tekshiradi: Toshkent vaqti bilan 10:00 dan keyin kuniga bir marta eslatmalarni yuboradi.
 * Server qayta yoqilsa ham takror ketmaydi (TgNotification orqali).
 * .env: TELEGRAM_REMINDERS=false bo'lsa o'chadi.
 */
@Injectable()
export class ReminderScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReminderScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private lastRun: string | null = null;
  private running = false;

  constructor(private finance: FinanceService, private tg: TelegramService) {}

  onApplicationBootstrap() {
    if (!this.tg.enabled || process.env.TELEGRAM_REMINDERS === "false") return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    setTimeout(() => void this.tick(), 20_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    const now = tashkentNow();
    if (this.running || this.lastRun === now.dateKey || now.minutes < START || now.minutes >= END) return;
    this.running = true;
    try {
      const res = await this.finance.runReminders(now.dateKey);
      this.lastRun = now.dateKey;
      this.logger.log(`Eslatmalar (${now.dateKey}): ${res.data.count} ta talaba, ${res.data.sent} ta xabar`);
    } catch (e: any) {
      this.logger.warn(`Eslatmalar xatosi: ${e?.message ?? e}`);
    } finally {
      this.running = false;
    }
  }
}
