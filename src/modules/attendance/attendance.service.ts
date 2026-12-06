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
      seccess: true,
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

    if (!lesson.groups.studentGroups.length) {
      throw new BadRequestException("Student not found whth this group");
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

    await this.prisma.attendance.create({
      data: {
        ...payload,
        teacher_id: currentUser.role == "TEACHER" ? currentUser.id : null,
        user_id: currentUser.role != "TEACHER" ? currentUser.id : null,
      },
    });

    return {
      success: true,
      message: "Attendance recorded",
    };
  }
}