import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Role, Status } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { CreateAttendanceDto } from "./dto/create.dto";
import { assertWithinLessonTime } from "src/common/utils/lesson-time";

@Injectable()
export class AttendanceService {
  constructor(private prisma: PrismaService) {}

  async getAllAttendance() {
    const attendances = await this.prisma.attendance.findMany();

    return {
      success: true,
      data: attendances,
    };
  }

  async createAttendance(
    payload: CreateAttendanceDto,
    currentUser: { id: number; role: Role },
  ) {
    const lesson = await this.prisma.lesson.findFirst({
      where: { id: payload.lesson_id },
      select: {
        created_at: true,
        group_id: true,
        lesson_date: true,
        groups: {
          select: {
            start_time: true,
            week_day: true,
            groupTeachers: { select: { teacher_id: true } },
            courses: { select: { duration_hours: true } },
            studentGroups: {
              where: {
                student_id: payload.student_id,
                status: Status.active,
              },
            },
          },
        },
      },
    });

    if (!lesson) {
      throw new NotFoundException("Lesson not found");
    }

    const cancelled = await this.prisma.lessonCancel.findFirst({
      where: { group_id: lesson.group_id, date: lesson.lesson_date },
      select: { reason: true },
    });
    if (cancelled) {
      throw new BadRequestException(`Bu kun dars bekor qilingan: ${cancelled.reason}`);
    }

    if (!lesson.groups.studentGroups.length) {
      throw new BadRequestException("Student not found with this group");
    }

    // Teacher: faqat o'z guruhi va faqat dars vaqtida.
    // ADMIN / SUPERADMIN: istalgan vaqtda.
    if (currentUser.role === Role.TEACHER) {
      const isTeacherOfGroup = lesson.groups.groupTeachers.some(
        (gt) => gt.teacher_id === currentUser.id,
      );

      if (!isTeacherOfGroup) {
        throw new ForbiddenException("This lesson is not assigned to you");
      }

      assertWithinLessonTime(lesson.groups, lesson.created_at);
    }

    const author = {
      teacher_id: currentUser.role === Role.TEACHER ? currentUser.id : null,
      user_id: currentUser.role !== Role.TEACHER ? currentUser.id : null,
    };

    // Yozuv bor bo'lsa yangilanadi, bo'lmasa yaratiladi
    const { count } = await this.prisma.attendance.updateMany({
      where: { lesson_id: payload.lesson_id, student_id: payload.student_id },
      // Kelgan deb belgilansa "sababli" belgisi olib tashlanadi
      data: { isPresent: payload.isPresent, ...(payload.isPresent ? { excused: false } : {}), ...author },
    });

    if (!count) {
      await this.prisma.attendance.create({ data: { ...payload, ...author } });
    }

    return {
      success: true,
      message: "Attendance recorded",
    };
  }
}