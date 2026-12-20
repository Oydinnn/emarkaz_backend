import { Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import type { Request } from "express";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { PrismaService } from "src/core/database/prisma.service";
import { BonusService } from "./bonus.service";
import { ManualBonusDto } from "./dto/manual-bonus.dto";
import { TeacherBonusDto } from "./dto/teacher-bonus.dto";

@ApiBearerAuth()
@Controller("bonus")
export class BonusController {
  constructor(private bonus: BonusService, private prisma: PrismaService) {}

  /** Admin faqat o'z filialidagi talabani ko'radi (tenant filtri) */
  private async ensureStudent(id: number) {
    const s = await this.prisma.student.findFirst({ where: { id }, select: { id: true } });
    if (!s) throw new NotFoundException("Talaba topilmadi");
  }

  @ApiOperation({ summary: `Mening bonus so'mlarim ${Role.STUDENT}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT)
  @Get("my")
  my(@Req() req: Request) {
    return this.bonus.summary(req["user"].id);
  }

  @ApiOperation({ summary: `Guruh talabalarining bonusi ${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get("groups/:groupId")
  async group(@Param("groupId", ParseIntPipe) groupId: number, @Req() req: Request) {
    // Admin faqat o'z filialidagi guruhni ko'radi (tenant filtri)
    const g = await this.prisma.group.findFirst({ where: { id: groupId }, select: { id: true } });
    if (!g) throw new NotFoundException("Guruh topilmadi");
    return this.bonus.groupSummary(groupId, req["user"]);
  }

  @ApiOperation({ summary: `Ustoz bonus beradi (1..100, kuniga 1 marta) ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER)
  @Post("teacher")
  teacherGive(@Body() dto: TeacherBonusDto, @Req() req: Request) {
    return this.bonus.teacherGive(dto, req["user"]);
  }

  @ApiOperation({ summary: `Talabaning bonus so'mlari ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("students/:id")
  async student(@Param("id", ParseIntPipe) id: number) {
    await this.ensureStudent(id);
    return this.bonus.summary(id);
  }

  @ApiOperation({ summary: `Qo'lda bonus berish/ayirish ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Post("students/:id")
  async manual(@Param("id", ParseIntPipe) id: number, @Body() dto: ManualBonusDto, @Req() req: Request) {
    await this.ensureStudent(id);
    return this.bonus.manual(id, dto.amount, dto.note, req["user"]);
  }
}
