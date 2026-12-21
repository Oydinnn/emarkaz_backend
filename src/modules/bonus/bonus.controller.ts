import { Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import type { Request } from "express";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { PrismaService } from "src/core/database/prisma.service";
import { BonusService } from "./bonus.service";
import { RatingService } from "./rating.service";
import { BirthdayService } from "./birthday.service";
import { ManualBonusDto } from "./dto/manual-bonus.dto";
import { TeacherBonusDto } from "./dto/teacher-bonus.dto";

@ApiBearerAuth()
@Controller("bonus")
export class BonusController {
  constructor(
    private bonus: BonusService,
    private prisma: PrismaService,
    private ratings: RatingService,
    private birthdays: BirthdayService,
  ) {}

  /** Admin faqat o'z filialidagi talabani ko'radi (tenant filtri) */
  private async ensureStudent(id: number) {
    const s = await this.prisma.student.findFirst({ where: { id }, select: { id: true } });
    if (!s) throw new NotFoundException("Talaba topilmadi");
  }

  @ApiOperation({ summary: `Mening bonus so'mlarim ${Role.STUDENT}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT)
  @Get("my")
  async my(@Req() req: Request) {
    const r = await this.bonus.summary(req["user"].id);
    const [badges, place] = await Promise.all([
      this.ratings.badgesOf(req["user"].id),
      this.ratings.myPlace(req["user"].id),
    ]);
    return { ...r, data: { ...r.data, badges, place } };
  }

  @ApiOperation({ summary: "Reyting: scope=group|course|branch, period=week|month|all" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER, Role.STUDENT)
  @Get("rating")
  rating(
    @Req() req: Request,
    @Query("scope") scope?: string,
    @Query("period") period?: string,
    @Query("group_id") groupId?: string,
    @Query("course_id") courseId?: string,
  ) {
    return this.ratings.rating(req["user"], {
      scope, period,
      group_id: groupId ? Number(groupId) : undefined,
      course_id: courseId ? Number(courseId) : undefined,
    });
  }

  @ApiOperation({ summary: "Oyning top-5 talabasi (filial)" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER, Role.STUDENT)
  @Get("top")
  top(@Req() req: Request) {
    return this.ratings.top(req["user"], 5);
  }

  @ApiOperation({ summary: `Bugun va shu hafta tug'ilgan kunlar ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("birthdays")
  birthdaysList() {
    return this.birthdays.upcoming(7);
  }

  @ApiOperation({ summary: `O'tgan oy g'oliblari (har kurs 1-o'rni) ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("winners/last-month")
  lastMonth(@Req() req: Request) {
    return this.ratings.lastMonthWinners(req["user"]);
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

  @ApiOperation({ summary: `Ustoz jazo sifatida ayiradi (1..100, izoh bilan, kuniga 1 marta) ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER)
  @Post("teacher/penalty")
  teacherPenalty(@Body() dto: TeacherBonusDto, @Req() req: Request) {
    return this.bonus.teacherPenalty(dto, req["user"]);
  }

  @ApiOperation({ summary: `Talabaning bonus so'mlari ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("students/:id")
  async student(@Param("id", ParseIntPipe) id: number) {
    await this.ensureStudent(id);
    const r = await this.bonus.summary(id);
    return { ...r, data: { ...r.data, badges: await this.ratings.badgesOf(id) } };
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
