import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { CreateAdminDto } from './dto/create.admin.dto';
import { UpdateAdminDto } from './dto/update.admin.dto';
import { ChangePasswordDto } from './dto/change.password.dto';
import * as bcrypt from "bcrypt";
import { Role, Status } from '@prisma/client';
import { currentBranchId } from 'src/common/tenant/tenant.context';
import { assertUsernameFree, normalizeUsername } from 'src/common/utills/username';
import { existsSync, unlinkSync } from 'fs';

@Injectable()
export class UsersService {
    constructor(private prisma: PrismaService) { }

    async getAllAdmins() {
        const admins = await this.prisma.user.findMany({
            where: {
                role: Role.ADMIN
            },
            select: {
                id: true,
                first_name: true,
                last_name: true,
                username: true,
                branch_id: true,
                phone: true,
                address: true,
                photo: true,
                role: true,
                status: true,
                is_branch_owner: true,
            },
            orderBy: { id: 'asc' },
        });

        return {
            success: true,
            data: admins
        };
    }

    async createAdmin(payload: CreateAdminDto) {
        const username = normalizeUsername(payload.username);

        const adminExists = await this.prisma.user.findFirst({
            where: { phone: payload.phone }
        });

        if (adminExists) throw new ConflictException("Bu telefon raqam band");

        await assertUsernameFree(this.prisma.$raw(), username);

        const hashPass = await bcrypt.hash(payload.password, 10);

        await this.prisma.user.create({
            data: {
                first_name: payload.first_name,
                last_name: payload.last_name,
                phone: payload.phone,
                address: payload.address,
                username,
                role: Role.ADMIN,
                password: hashPass,
                branch_id: currentBranchId(),
            }
        });

        return {
            success: true,
            message: "create admin successfully"
        };
    }

    async updateAdmin(
        id: number,
        payload: UpdateAdminDto,
        actor: { id: number; role: string; branch_id: number | null },
    ) {
        const raw = this.prisma.$raw();
        const target = await raw.user.findUnique({ where: { id } });

        // SUPERADMIN va boshqa rollarga tegib bo'lmaydi; boshqa filial admini ko'rinmaydi
        if (!target || target.role !== Role.ADMIN) {
            throw new NotFoundException("Admin topilmadi");
        }
        if (actor.role !== Role.SUPERADMIN && target.branch_id !== actor.branch_id) {
            throw new NotFoundException("Admin topilmadi");
        }

        // Asosiy admin hisobini (parol, login, status) oddiy admin o'zgartira olmaydi
        if (target.is_branch_owner && actor.role !== Role.SUPERADMIN && target.id !== actor.id) {
            throw new ForbiddenException("Filialning asosiy adminini faqat o'zi yoki SUPERADMIN o'zgartiradi");
        }

        // Oddiy admin faqat o'zini o'zgartiradi; boshqa adminlarni faqat asosiy admin o'zgartiradi.
        // Asosiy admin belgisi tokendan emas, har safar bazadan o'qiladi.
        if (actor.role !== Role.SUPERADMIN && target.id !== actor.id) {
            const me = await raw.user.findUnique({
                where: { id: actor.id },
                select: { is_branch_owner: true },
            });
            if (!me?.is_branch_owner) {
                throw new ForbiddenException("Siz faqat o'z hisobingizni o'zgartira olasiz");
            }
        }

        // O'zini nofaol qila olmaydi
        if (payload.status && payload.status !== Status.active && target.id === actor.id) {
            throw new BadRequestException("O'zingizni nofaol qila olmaysiz");
        }

        const data: any = {};

        if (payload.username) {
            const username = normalizeUsername(payload.username);
            if (username !== target.username) {
                await assertUsernameFree(raw, username, { kind: "user", id });
                data.username = username;
            }
        }

        if (payload.phone && payload.phone !== target.phone) {
            const dup = await raw.user.findFirst({
                where: { phone: payload.phone, branch_id: target.branch_id, NOT: { id } },
                select: { id: true },
            });
            if (dup) throw new ConflictException("Bu telefon raqam band");
            data.phone = payload.phone;
        }

        if (payload.first_name) data.first_name = payload.first_name;
        if (payload.last_name) data.last_name = payload.last_name;
        if (payload.address) data.address = payload.address;
        if (payload.status) data.status = payload.status;
        if (payload.password) data.password = await bcrypt.hash(payload.password, 10);

        const updated = await raw.user.update({
            where: { id },
            data,
            select: {
                id: true,
                first_name: true,
                last_name: true,
                username: true,
                branch_id: true,
                phone: true,
                address: true,
                status: true,
            },
        });

        return {
            success: true,
            message: "Admin updated successfully",
            data: updated,
        };
    }

    /** Har filialda bitta asosiy admin. Faqat SUPERADMIN belgilaydi. */
    async setBranchOwner(id: number, value: boolean, actorId: number) {
        const raw = this.prisma.$raw();
        const target = await raw.user.findUnique({ where: { id } });
        if (!target || target.role !== Role.ADMIN || target.branch_id === null) {
            throw new NotFoundException("Admin topilmadi");
        }
        const branchId = target.branch_id;

        await raw.$transaction(async (tx) => {
            if (value) {
                await tx.user.updateMany({
                    where: { branch_id: branchId, is_branch_owner: true },
                    data: { is_branch_owner: false },
                });
            }
            await tx.user.update({ where: { id }, data: { is_branch_owner: value } });
            await tx.auditLog.create({
                data: {
                    branch_id: branchId,
                    actor_id: actorId,
                    actor_role: Role.SUPERADMIN,
                    action: "branch_owner.set",
                    entity: "User",
                    entity_id: id,
                    before: { is_branch_owner: target.is_branch_owner },
                    after: { is_branch_owner: value },
                },
            });
        });

        return { success: true, message: "Asosiy admin belgisi yangilandi" };
    }

    /** Har kim (admin, o'qituvchi, talaba) o'z parolini eski parol bilan o'zgartiradi */
    async changeMyPassword(
        me: { id: number; role: string },
        payload: ChangePasswordDto,
    ) {
        const raw = this.prisma.$raw();
        const isStaff = me.role === Role.SUPERADMIN || me.role === Role.ADMIN;

        let acc: { password: string } | null = null;
        if (isStaff) acc = await raw.user.findUnique({ where: { id: me.id } });
        else if (me.role === Role.TEACHER) acc = await raw.teacher.findUnique({ where: { id: me.id } });
        else if (me.role === Role.STUDENT) acc = await raw.student.findUnique({ where: { id: me.id } });

        if (!acc) throw new NotFoundException("Hisob topilmadi");

        const ok = await bcrypt.compare(payload.old_password, acc.password);
        if (!ok) throw new ForbiddenException("Eski parol noto'g'ri");

        const hash = await bcrypt.hash(payload.new_password, 10);
        if (isStaff) await raw.user.update({ where: { id: me.id }, data: { password: hash } });
        else if (me.role === Role.TEACHER) await raw.teacher.update({ where: { id: me.id }, data: { password: hash } });
        else await raw.student.update({ where: { id: me.id }, data: { password: hash } });

        return { success: true, message: "Parol muvaffaqiyatli o'zgartirildi" };
    }
    private removeUploadFile(name?: string | null) {
        if (!name) return;
        const path = `./src/uploads/${name.split("/").pop()}`;
        try {
            if (existsSync(path)) unlinkSync(path);
        } catch { /* fayl o'chmasa ham davom etamiz */ }
    }

    /** Har kim (admin, o'qituvchi, talaba) o'z rasmini almashtiradi */
    async changeMyPhoto(me: { id: number; role: string }, filename?: string) {
        if (!filename) throw new BadRequestException("Rasm yuborilmadi");

        const raw = this.prisma.$raw();
        const isStaff = me.role === Role.SUPERADMIN || me.role === Role.ADMIN;

        let acc: { photo: string | null } | null = null;
        if (isStaff) acc = await raw.user.findUnique({ where: { id: me.id }, select: { photo: true } });
        else if (me.role === Role.TEACHER) acc = await raw.teacher.findUnique({ where: { id: me.id }, select: { photo: true } });
        else if (me.role === Role.STUDENT) acc = await raw.student.findUnique({ where: { id: me.id }, select: { photo: true } });

        if (!acc) {
            this.removeUploadFile(filename);
            throw new NotFoundException("Hisob topilmadi");
        }

        if (isStaff) await raw.user.update({ where: { id: me.id }, data: { photo: filename } });
        else if (me.role === Role.TEACHER) await raw.teacher.update({ where: { id: me.id }, data: { photo: filename } });
        else await raw.student.update({ where: { id: me.id }, data: { photo: filename } });

        this.removeUploadFile(acc.photo);

        return { success: true, message: "Rasm yangilandi", data: { photo: filename } };
    }

    async getMe(userId: number, role: string) {
        let profile: any = null;
        if (role === Role.SUPERADMIN || role === Role.ADMIN) {
            const user = await this.prisma.$raw().user.findUnique({
                where: { id: userId }
            });
            if (user) {
                profile = {
                    id: user.id,
                    full_name: `${user.first_name} ${user.last_name}`,
                    username: user.username,
                    phone: user.phone,
                    photo: user.photo,
                    role: user.role,
                    is_branch_owner: user.is_branch_owner
                };
            }
        } else if (role === Role.TEACHER) {
            const teacher = await this.prisma.teacher.findUnique({
                where: { id: userId },
                include: {
                    groupTeachers: {
                        include: {
                            group: true
                        }
                    }
                }
            });
            if (teacher) {
                profile = {
                    id: teacher.id,
                    full_name: teacher.full_name,
                    username: teacher.username,
                    phone: teacher.phone,
                    photo: teacher.photo,
                    address: teacher.address,
                    status: teacher.status,
                    created_at: teacher.created_at,
                    role: 'TEACHER',
                    groups: teacher.groupTeachers.map(gt => ({
                        id: gt.group.id,
                        name: gt.group.name
                    }))
                };
            }
        } else if (role === Role.STUDENT) {
            const student = await this.prisma.student.findUnique({
                where: { id: userId },
                include: {
                    studentGroups: {
                        where: { status: Status.active },
                        include: {
                            groups: true
                        }
                    }
                }
            });
            if (student) {
                profile = {
                    id: student.id,
                    full_name: student.full_name,
                    username: student.username,
                    phone: student.phone,
                    photo: student.photo,
                    birth_date: student.birth_date,
                    address: student.address,
                    status: student.status,
                    created_at: student.created_at,
                    role: 'STUDENT',
                    groups: student.studentGroups.map(sg => ({
                        id: sg.groups.id,
                        name: sg.groups.name
                    }))
                };
            }
        }

        return {
            success: !!profile,
            data: profile
        };
    }

    async getDashboardStats() {
        const [groups, courses, students, teachers] = await Promise.all([
            this.prisma.group.count(),
            this.prisma.course.count(),
            this.prisma.student.count({ where: { status: 'active' } }),
            this.prisma.teacher.count()
        ]);

        return {
            success: true,
            data: {
                groups,
                courses,
                students,
                teachers
            }
        };
    }
}