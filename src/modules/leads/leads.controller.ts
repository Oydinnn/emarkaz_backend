import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { LeadDto, LeadLostDto, LeadTrialDto } from "./dto/lead.dto";
import { LeadsService } from "./leads.service";

@ApiBearerAuth()
@Controller("leads")
export class LeadsController {
  constructor(private leads: LeadsService) {}

  @ApiOperation({ summary: `Ustoz: o'z guruhlariga probniyga yozilganlar` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER)
  @Get("teacher-trials")
  teacherTrials(@Req() req) {
    return this.leads.teacherTrials(req.user);
  }

  @ApiOperation({ summary: `Probniy natijalari (oy bo'yicha) ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Get("stats")
  stats(@Query("month") month?: string) {
    return this.leads.stats(month);
  }

  @ApiOperation({ summary: `Telefon bo'yicha takrorlanishni tekshirish ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Get("check-phone")
  checkPhone(@Query("phone") phone: string, @Query("except") except?: string) {
    const id = except ? Number(except) : undefined;
    return this.leads.checkPhone(phone ?? "", Number.isInteger(id) ? id : undefined);
  }

  @ApiOperation({ summary: `Arizalar ro'yxati ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Get()
  list(@Query("status") status?: string, @Query("q") q?: string) {
    return this.leads.list(status, q);
  }

  @ApiOperation({ summary: `Ariza qo'shish ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post()
  create(@Body() dto: LeadDto, @Req() req) {
    return this.leads.create(dto, req.user);
  }

  @ApiOperation({ summary: `Arizani tahrirlash ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Patch(":id")
  update(@Param("id", ParseIntPipe) id: number, @Body() dto: LeadDto, @Req() req) {
    return this.leads.update(id, dto, req.user);
  }

  @ApiOperation({ summary: `Probniyga yozish (o'quvchi guruhga qo'shiladi) ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post(":id/trial")
  trial(@Param("id", ParseIntPipe) id: number, @Body() dto: LeadTrialDto, @Req() req) {
    return this.leads.trial(id, dto, req.user);
  }

  @ApiOperation({ summary: `Qoldi ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post(":id/joined")
  joined(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.leads.joined(id, req.user);
  }

  @ApiOperation({ summary: `Qolmadi (sababi majburiy) ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post(":id/lost")
  lost(@Param("id", ParseIntPipe) id: number, @Body() dto: LeadLostDto, @Req() req) {
    return this.leads.lost(id, dto, req.user);
  }

  @ApiOperation({ summary: `Arizani qayta ochish ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post(":id/reopen")
  reopen(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.leads.reopen(id, req.user);
  }
}
