import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Param,
    ParseIntPipe,
    Patch,
    Post,
    Req,
    UploadedFile,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { BranchOwnerDto } from './dto/branch.owner.dto';
import { UsersService } from './users.service';
import { CreateAdminDto } from './dto/create.admin.dto';
import { UpdateAdminDto } from './dto/update.admin.dto';
import { ChangePasswordDto } from './dto/change.password.dto';
import { AuthGuard } from 'src/common/guards/jwt-auth.guard';
import { Roles } from 'src/common/decorators/role';
import { Role } from '@prisma/client';
import { RolesGuard } from 'src/common/guards/role.guard';
import { BranchOwnerGuard } from 'src/common/guards/branch-owner.guard';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';

const IMAGE_EXT: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
};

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
        summary: `${Role.SUPERADMIN}, filialning asosiy admini: yangi admin yaratish`
    })
    @UseGuards(AuthGuard, RolesGuard, BranchOwnerGuard)
    @Roles(Role.ADMIN, Role.SUPERADMIN)
    @Post("admin")
    createAdmin(@Body() payload: CreateAdminDto) {
        return this.userService.createAdmin(payload)
    }

    @ApiOperation({
        summary: `${Role.SUPERADMIN}, ${Role.ADMIN}: adminni tahrirlash, parol, status (oddiy admin faqat o'zini)`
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
        summary: `${Role.SUPERADMIN}: filialning asosiy adminini belgilash`
    })
    @UseGuards(AuthGuard, RolesGuard)
    @Roles(Role.SUPERADMIN)
    @Patch("admin/:id/branch-owner")
    setBranchOwner(
        @Param("id", ParseIntPipe) id: number,
        @Body() payload: BranchOwnerDto,
        @Req() req,
    ) {
        return this.userService.setBranchOwner(id, payload.value, req.user.id)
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
        summary: "O'z rasmini yuklash (hamma rol): jpg, png, webp, 2 MB gacha"
    })
    @UseGuards(AuthGuard)
    @Patch('me/photo')
    @UseInterceptors(FileInterceptor("photo", {
        storage: diskStorage({
            destination: "./src/uploads",
            filename: (req, file, cb) => {
                cb(null, `${Date.now()}.${IMAGE_EXT[file.mimetype] ?? "bin"}`);
            },
        }),
        limits: { fileSize: 2 * 1024 * 1024 },
        fileFilter: (req, file, cb) => {
            if (!IMAGE_EXT[file.mimetype]) {
                return cb(new BadRequestException("Faqat jpg, png yoki webp rasm yuklash mumkin"), false);
            }
            cb(null, true);
        },
    }))
    changeMyPhoto(@UploadedFile() file: Express.Multer.File, @Req() req) {
        return this.userService.changeMyPhoto(req.user, file?.filename)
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