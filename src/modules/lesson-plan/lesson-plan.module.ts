import { Module } from "@nestjs/common";
import { PrismaModule } from "src/core/database/prisma.module";
import { LessonPlanController } from "./lesson-plan.controller";
import { LessonPlanService } from "./lesson-plan.service";

@Module({
    imports: [PrismaModule],
    controllers: [LessonPlanController],
    providers: [LessonPlanService],
})
export class LessonPlanModule { }