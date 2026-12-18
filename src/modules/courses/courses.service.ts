import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateCourseDto } from './dto/create.dto';
import { UpdateCourseDto } from './dto/update.dto '; //
import { BillingType, Status } from '@prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { currentBranchId } from 'src/common/tenant/tenant.context';

@Injectable()
export class CoursesService {
    constructor(private prisma: PrismaService) {}

    async getAllCourses() {
        const courses = await this.prisma.course.findMany({
            where: { status: Status.active }
        });

        return {
            success: true,
            data: courses
        };
    }

    /** Turi va paket darslar sonini tekshiradi; oylik kursda package_lessons null bo'ladi */
    private billingFields(type: BillingType, lessons: number | null | undefined) {
        if (type === BillingType.PACKAGE) {
            if (!lessons) throw new BadRequestException("Paket kurs uchun paketdagi darslar sonini kiriting");
            return { billing_type: type, package_lessons: lessons };
        }
        return { billing_type: type, package_lessons: null };
    }

    /** Qo'shimcha (bepul) darslar faqat oylik kursda bo'ladi */
    private extraField(type: BillingType, allow: boolean | undefined) {
        return { allow_extra_lessons: type === BillingType.MONTHLY ? allow === true : false };
    }

    async createCourse(payload: CreateCourseDto) {
        const existCourse = await this.prisma.course.findFirst({
            where: { name: payload.name }
        });

        if (existCourse) {
            throw new ConflictException("Course already exists");
        }

        await this.prisma.course.create({
            data: {
                name: payload.name,
                description: payload.description,
                price: payload.price,
                duration_month: payload.duration_month,
                duration_hours: payload.duration_hours,
                ...this.billingFields(payload.billing_type ?? BillingType.MONTHLY, payload.package_lessons),
                ...this.extraField(payload.billing_type ?? BillingType.MONTHLY, payload.allow_extra_lessons),
                branch_id: currentBranchId(),
                // status подставится автоматически из @default(active) в схеме
            }
        });

        return {
            success: true,
            message: "Course created"
        };
    }

    // ✏️ Обновление курса
    async updateCourse(id: number, payload: UpdateCourseDto) {
        // 1. Проверяем, существует ли курс
        const existingCourse = await this.prisma.course.findFirst({
            where: { id }
        });

        if (!existingCourse) {
            throw new NotFoundException(`Course with ID ${id} not found`);
        }

        // 2. Если меняют имя, проверяем, не занято ли оно другим курсом
        if (payload.name && payload.name !== existingCourse.name) {
            const duplicate = await this.prisma.course.findFirst({
                where: {
                    name: payload.name,
                    id: { not: id } // Исключаем текущий курс из проверки
                }
            });

            if (duplicate) {
                throw new ConflictException("Course with this name already exists");
            }
        }

        // 3. To'lov turi: hisoblari bor kursda turi va paket darslar sonini o'zgartirib bo'lmaydi
        const billing = this.billingFields(
            payload.billing_type ?? existingCourse.billing_type,
            payload.package_lessons !== undefined ? payload.package_lessons : existingCourse.package_lessons,
        );
        const billingChanged =
            billing.billing_type !== existingCourse.billing_type ||
            billing.package_lessons !== existingCourse.package_lessons;
        if (billingChanged) {
            const used = await this.prisma.studentCharge.count({ where: { group: { course_id: id } } });
            if (used > 0) {
                throw new ConflictException(
                    "Bu kurs guruhlarida to'lov hisoblari bor, to'lov turini va paket darslar sonini o'zgartirib bo'lmaydi",
                );
            }
        }

        // 4. Обновляем данные
        await this.prisma.course.update({
            where: { id },
            data: {
                name: payload?.name,
                description: payload?.description,
                price: payload?.price,
                duration_hours: payload?.duration_hours,
                duration_month: payload?.duration_month,
                ...billing,
                ...this.extraField(
                    billing.billing_type,
                    payload.allow_extra_lessons !== undefined ? payload.allow_extra_lessons : existingCourse.allow_extra_lessons,
                ),
            }
        });

        return {
            success: true,
            message: "Course updated"
        };
    }

    // 🗑️ Удаление курса
    async deleteCourse(id: number) {
        // 1. Проверяем, существует ли курс
        const existingCourse = await this.prisma.course.findFirst({
            where: { id }
        });

        if (!existingCourse) {
            throw new NotFoundException(`Course with ID ${id} not found`);
        }

        // 2. Удаляем (Hard Delete)
        // Если нужно мягкое удаление, используй update: { where: { id }, data: { status: Status.inactive } }
        await this.prisma.course.delete({
            where: { id }
        });

        return {
            success: true,
            message: "Course deleted"
        };
    }
}