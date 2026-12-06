import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, UseGuards, Req } from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateAdminDto } from './dto/create.admin.dto';
import { UpdateAdminDto } from './dto/update.admin.dto';
import { ChangePasswordDto } from './dto/change.password.dto';
import { AuthGuard } from 'src/common/guards/jwt-auth.guard';
import { Roles } from 'src/common/decorators/role';
import { Role } from '@prisma/client';
import { RolesGuard } from 'src/common/guards/role.guard';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';


@ApiBearerAuth()
@Controller('users')
export class UsersController {
    constructor(private readonly userService: UsersService) { }

    @ApiOperation({
        summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`
    })
    @UseGuards(AuthGuard, RolesGuard)
    @Roles(Role.ADMIN, Role.SUPERADMIN)
    @Get('admin/all')
    getAllAdmins() {
        return this.userService.getAllAdmins()
    }

    @ApiOperation({
        summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`
    })
    @UseGuards(AuthGuard, RolesGuard)
    @Roles(Role.ADMIN, Role.SUPERADMIN)
    @Post("admin")
    createAdmin(@Body() payload: CreateAdminDto) {
        return this.userService.createAdmin(payload)
    }

    @ApiOperation({
        summary: `${Role.SUPERADMIN}, ${Role.ADMIN}: adminni tahrirlash, parol, status`
    })
    @UseGuards(AuthGuard, RolesGuard)
    @Roles(Role.ADMIN, Role.SUPERADMIN)
    @Patch("admin/:id")
    updateAdmin(
        @Param("id", ParseIntPipe) id: number,
        @Body() payload: UpdateAdminDto,
        @Req() req,
    ) {
        return this.userService.updateAdmin(id, payload, req.user)
    }

    @ApiOperation({
        summary: "O'z parolini o'zgartirish (hamma rol)"
    })
    @UseGuards(AuthGuard)
    @Patch('me/password')
    changeMyPassword(@Body() payload: ChangePasswordDto, @Req() req) {
        return this.userService.changeMyPassword(req.user, payload)
    }

    @ApiOperation({
        summary: 'Get current user profile details'
    })
    @UseGuards(AuthGuard)
    @Get('me')
    getMe(@Req() req) {
        const userId = req.user.id;
        const role = req.user.role;
        return this.userService.getMe(userId, role);
    }

    @ApiOperation({
        summary: 'Get counts of groups, courses, students, and teachers'
    })
    @UseGuards(AuthGuard)
    @Get('dashboard-stats')
    getDashboardStats() {
        return this.userService.getDashboardStats();
    }
}