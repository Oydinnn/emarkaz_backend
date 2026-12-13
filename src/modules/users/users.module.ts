import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { BranchOwnerGuard } from 'src/common/guards/branch-owner.guard';

@Module({
  controllers: [UsersController],
  providers: [UsersService, BranchOwnerGuard]
})
export class UsersModule {}
