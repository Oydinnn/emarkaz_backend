import { Module } from '@nestjs/common';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';
import { TelegramService } from 'src/common/telegram/telegram.service';
import { StudentGroupController } from './student-group/student-group.controller';
import { StudentGroupService } from './student-group/student-group.service';
import { FinanceModule } from '../finance/finance.module';

@Module({
  imports: [FinanceModule],
  controllers: [GroupsController, StudentGroupController],
  providers: [GroupsService, StudentGroupService, TelegramService]
})
export class GroupsModule {}
