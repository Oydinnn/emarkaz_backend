import { Module } from "@nestjs/common";
import { PrismaModule } from "src/core/database/prisma.module";
import { BranchOwnerGuard } from "src/common/guards/branch-owner.guard";
import { FinanceController } from "./finance.controller";
import { FinanceService } from "./finance.service";
import { ReminderScheduler } from "./reminder.scheduler";

@Module({
  imports: [PrismaModule],
  controllers: [FinanceController],
  providers: [FinanceService, BranchOwnerGuard, ReminderScheduler],
  exports: [FinanceService],
})
export class FinanceModule {}
