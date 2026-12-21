import { Module } from "@nestjs/common";
import { PrismaModule } from "src/core/database/prisma.module";
import { BonusModule } from "../bonus/bonus.module";
import { TeamController } from "./team.controller";
import { TeamService } from "./team.service";

@Module({
  imports: [PrismaModule, BonusModule],
  controllers: [TeamController],
  providers: [TeamService],
})
export class TeamModule {}
