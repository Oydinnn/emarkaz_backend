import { Module } from '@nestjs/common';
import { HomeworkController } from './homework.controller';
import { HomeworkService } from './homework.service';
import { HomeworkReminderScheduler } from './homework-reminder.scheduler';
import { HomeworkStatsService } from './homework-stats.service';

@Module({
  controllers: [HomeworkController],
  providers: [HomeworkService, HomeworkReminderScheduler, HomeworkStatsService]
})
export class HomeworkModule {}
