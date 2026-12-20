import { Module } from '@nestjs/common';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';
import { StudentGroupController } from './student-group/student-group.controller';
import { StudentGroupService } from './student-group/student-group.service';
import { FinanceModule } from '../finance/finance.module';
import { BonusModule } from '../bonus/bonus.module';

@Module({
  imports: [FinanceModule, BonusModule],
  controllers: [GroupsController, StudentGroupController],
  providers: [GroupsService, StudentGroupService]
})
export class GroupsModule {}
