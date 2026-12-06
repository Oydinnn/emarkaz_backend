import { Body, Controller, Get, Param, ParseIntPipe, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { LessonPlanService } from "./lesson-plan.service";
import { SavePlanDto } from "./dto/save.plan.dto";

@ApiBearerAuth()
@Controller("groups/:groupId/plan")
export class LessonPlanController {
    constructor(private readonly service: LessonPlanService) { }

    @ApiOperation({ summary: "Oylik dars rejasi (hamma rol, o'z guruhi)" })
    @UseGuards(AuthGuard, RolesGuard)
    @Roles(Role.STUDENT, Role.TEACHER, Role.ADMIN, Role.SUPERADMIN)
    @Get()
    getPlan(
        @Param("groupId", ParseIntPipe) groupId: number,
        @Query("month") month: string,
        @Req() req,
    ) {
        return this.service.getPlan(groupId, month, req.user);
    }

    @ApiOperation({ summary: "Oylik dars rejasini saqlash (butun oy)" })
    @UseGuards(AuthGuard, RolesGuard)
    @Roles(Role.TEACHER, Role.ADMIN, Role.SUPERADMIN)
    @Put()
    savePlan(
        @Param("groupId", ParseIntPipe) groupId: number,
        @Body() payload: SavePlanDto,
        @Req() req,
    ) {
        return this.service.savePlan(groupId, payload, req.user);
    }
}