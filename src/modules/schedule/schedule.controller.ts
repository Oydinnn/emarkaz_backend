import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { BusyDto } from "./dto/schedule.dto";
import { ScheduleService } from "./schedule.service";

@ApiBearerAuth()
@Controller("schedule")
export class ScheduleController {
  constructor(private schedule: ScheduleService) {}

  @ApiOperation({ summary: `Grafik uchun ustozlar ro'yxati ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Get("teachers")
  teachers() {
    return this.schedule.teachers();
  }

  @ApiOperation({ summary: `Bo'sh vaqt qidirish ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Get("free")
  free(
    @Query("day") day: string,
    @Query("start") start: string,
    @Query("duration") duration?: string,
    @Query("course_id") courseId?: string,
  ) {
    const c = courseId ? Number(courseId) : undefined;
    return this.schedule.free(day, start, duration ? Number(duration) : 60, Number.isInteger(c) ? c : undefined);
  }

  @ApiOperation({ summary: `Ustozning haftalik grafigi (ustoz — faqat o'ziniki)` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER, Role.ADMIN, Role.SUPERADMIN)
  @Get()
  week(@Req() req, @Query("teacher_id") teacherId?: string) {
    const id = teacherId ? Number(teacherId) : undefined;
    return this.schedule.week(req.user, Number.isInteger(id) ? id : undefined);
  }

  @ApiOperation({ summary: `Band vaqt qo'shish` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER, Role.ADMIN, Role.SUPERADMIN)
  @Post("busy")
  add(@Body() dto: BusyDto, @Req() req) {
    return this.schedule.addBusy(req.user, dto);
  }

  @ApiOperation({ summary: `Band vaqtni o'chirish` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER, Role.ADMIN, Role.SUPERADMIN)
  @Delete("busy/:id")
  remove(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.schedule.removeBusy(req.user, id);
  }
}
