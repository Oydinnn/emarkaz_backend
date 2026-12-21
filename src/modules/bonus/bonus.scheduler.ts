import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { BonusService } from "./bonus.service";
import { RatingService } from "./rating.service";
import { BirthdayService } from "./birthday.service";
import { TeacherBonusService } from "./teacher-bonus.service";
import { tashkentNow } from "src/common/utils/lesson-time";

/**
 * Server yoqilganda va har soatda bonuslarni qayta hisoblaydi:
 * yangi oy boshlanganda oy bonuslari shu orqali tushadi, qolgan holatlar ham o'zini tuzatadi.
 */
@Injectable()
export class BonusScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BonusScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private bonus: BonusService, private rating: RatingService, private birthday: BirthdayService, private teacherBonus: TeacherBonusService) {}

  onApplicationBootstrap() {
    if (process.env.BONUS_SCHEDULER === "false") return;
    this.timer = setInterval(() => void this.run(), 60 * 60_000);
    setTimeout(() => void this.run(), 15_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.bonus.recomputeAll();
      this.logger.log(`Bonuslar qayta hisoblandi: ${n} ta talaba-guruh`);
      const now = tashkentNow();
      // Tug'ilgan kunlar: har kuni 09:00–21:00 oralig'ida (har biri bir marta)
      if (now.minutes >= 9 * 60 && now.minutes < 21 * 60) {
        const b = await this.birthday.run();
        if (b.bonus || b.sent) this.logger.log(`Tug'ilgan kunlar: ${b.bonus} ta bonus, ${b.sent} ta guruhga tabrik`);
      }
      // Oy boshida (1-3 kunlari, 10:00 dan keyin) o'tgan oy natijalari Telegram guruhlariga e'lon qilinadi
      if (Number(now.dateKey.slice(8, 10)) <= 3 && now.minutes >= 10 * 60) {
        const sent = await this.rating.announceMonth();
        if (sent) this.logger.log(`Oylik reyting e'lon qilindi: ${sent} ta guruh`);
        const tb = await this.teacherBonus.monthly();
        if (tb.attendance || tb.best) {
          this.logger.log(`Ustozlar oylik bonusi: davomat ${tb.attendance} ta, oyning ustozi ${tb.best} ta`);
        }
      }
    } catch (e: any) {
      this.logger.warn(`Bonus hisoblash xatosi: ${e?.message ?? e}`);
    } finally {
      this.running = false;
    }
  }
}
