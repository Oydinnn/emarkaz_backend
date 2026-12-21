import { Module } from "@nestjs/common";
import { PrismaModule } from "src/core/database/prisma.module";
import { BonusController } from "./bonus.controller";
import { BonusService } from "./bonus.service";
import { BonusScheduler } from "./bonus.scheduler";
import { RatingService } from "./rating.service";
import { BirthdayService } from "./birthday.service";

@Module({
  imports: [PrismaModule],
  controllers: [BonusController],
  providers: [BonusService, BonusScheduler, RatingService, BirthdayService],
  exports: [BonusService, RatingService],
})
export class BonusModule {}
