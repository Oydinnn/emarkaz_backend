import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { PhoneVisibilityDto, TeacherBonusDto, ThanksDto } from "./dto/team.dto";
import { TeamService } from "./team.service";

@ApiBearerAuth()
@Controller("team")
export class TeamController {
  constructor(private team: TeamService) {}

  @ApiOperation({ summary: `Jamoamiz: ustozlar, tug'ilgan kunlar, rahmat devori` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER, Role.ADMIN, Role.SUPERADMIN)
  @Get()
  list(@Req() req) {
    return this.team.team(req.user);
  }

  @ApiOperation({ summary: `Rahmat yozish` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER, Role.ADMIN, Role.SUPERADMIN)
  @Post("thanks")
  thank(@Body() dto: ThanksDto, @Req() req) {
    return this.team.thank(req.user, dto);
  }

  @ApiOperation({ summary: `Rahmatni o'chirish ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Delete("thanks/:id")
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.team.removeThanks(id);
  }

  @ApiOperation({ summary: `Mening bonus so'mlarim ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER)
  @Get("my-bonus")
  myBonus(@Req() req) {
    return this.team.myBonus(req.user.id);
  }

  @ApiOperation({ summary: `Ustozga bonus berish ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post("bonus")
  bonus(@Body() dto: TeacherBonusDto, @Req() req) {
    return this.team.manualBonus(req.user, dto.teacher_id, dto.amount, dto.note);
  }

  @ApiOperation({ summary: `Telefonim jamoaga ko'rinsinmi ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER)
  @Get("phone-visibility")
  myPhone(@Req() req) {
    return this.team.myPhoneVisibility(req.user.id);
  }

  @ApiOperation({ summary: `Telefonim jamoaga ko'rinsinmi ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.TEACHER)
  @Patch("phone-visibility")
  setPhone(@Body() dto: PhoneVisibilityDto, @Req() req) {
    return this.team.setPhoneVisibility(req.user.id, dto.show_phone);
  }
}
