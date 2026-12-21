import { Module } from "@nestjs/common";
import { PrismaModule } from "src/core/database/prisma.module";
import { BonusController } from "./bonus.controller";
import { BonusService } from "./bonus.service";
import { BonusScheduler } from "./bonus.scheduler";
import { RatingService } from "./rating.service";
import { BirthdayService } from "./birthday.service";
import { TeacherBonusService } from "./teacher-bonus.service";

@Module({
  imports: [PrismaModule],
  controllers: [BonusController],
  providers: [BonusService, BonusScheduler, RatingService, BirthdayService, TeacherBonusService],
  exports: [BonusService, RatingService, TeacherBonusService],
})
export class BonusModule {}
