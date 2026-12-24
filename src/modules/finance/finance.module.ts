import { Module } from "@nestjs/common";
import { PrismaModule } from "src/core/database/prisma.module";
import { BranchOwnerGuard } from "src/common/guards/branch-owner.guard";
import { FinanceController } from "./finance.controller";
import { FinanceService } from "./finance.service";
import { ReminderScheduler } from "./reminder.scheduler";
import { GroupReminderService } from "./group-reminder.service";
import { BonusModule } from "src/modules/bonus/bonus.module";

@Module({
  imports: [PrismaModule, BonusModule],
  controllers: [FinanceController],
  providers: [FinanceService, BranchOwnerGuard, ReminderScheduler, GroupReminderService],
  exports: [FinanceService],
})
export class FinanceModule {}
