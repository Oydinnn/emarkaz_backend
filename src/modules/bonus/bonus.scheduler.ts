import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { BonusService } from "./bonus.service";

/**
 * Server yoqilganda va har soatda bonuslarni qayta hisoblaydi:
 * yangi oy boshlanganda oy bonuslari shu orqali tushadi, qolgan holatlar ham o'zini tuzatadi.
 */
@Injectable()
export class BonusScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BonusScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private bonus: BonusService) {}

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
    } catch (e: any) {
      this.logger.warn(`Bonus hisoblash xatosi: ${e?.message ?? e}`);
    } finally {
      this.running = false;
    }
  }
}
