import { Module } from "@nestjs/common";
import { PrismaModule } from "src/core/database/prisma.module";
import { BonusController } from "./bonus.controller";
import { BonusService } from "./bonus.service";
import { BonusScheduler } from "./bonus.scheduler";

@Module({
  imports: [PrismaModule],
  controllers: [BonusController],
  providers: [BonusService, BonusScheduler],
  exports: [BonusService],
})
export class BonusModule {}
