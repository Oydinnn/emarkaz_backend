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
import { CreateAttendanceCommentDto } from "./dto/comment.dto";
import { currentBranchId } from "src/common/tenant/tenant.context";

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

  /** Kelmagan talaba katagiga izoh. Kim va qachon yozgani saqlanadi, keyin o'zgartirilmaydi. */
  async addComment(
    payload: CreateAttendanceCommentDto,
    currentUser: { id: number; role: Role },
  ) {
    const group = await this.prisma.group.findFirst({
      where: { id: payload.group_id },
      select: { id: true, groupTeachers: { select: { teacher_id: true } } },
    });
    if (!group) throw new NotFoundException("Guruh topilmadi");

    if (
      currentUser.role === Role.TEACHER &&
      !group.groupTeachers.some((t) => t.teacher_id === currentUser.id)
    ) {
      throw new ForbiddenException("Siz bu guruhning ustozi emassiz");
    }

    const date = new Date(`${payload.date}T00:00:00.000Z`);
    const lesson = await this.prisma.lesson.findFirst({
      where: { group_id: payload.group_id, lesson_date: date },
      select: { id: true },
    });
    const att = lesson
      ? await this.prisma.attendance.findFirst({
          where: { lesson_id: lesson.id, student_id: payload.student_id },
          select: { isPresent: true },
        })
      : null;
    if (!att || att.isPresent) {
      throw new BadRequestException("Izohni faqat darsga kelmagan talabaga yozish mumkin");
    }

    let author_name = "";
    if (currentUser.role === Role.TEACHER) {
      const t = await this.prisma.teacher.findFirst({
        where: { id: currentUser.id },
        select: { full_name: true },
      });
      author_name = t?.full_name ?? "Ustoz";
    } else {
      const u = await this.prisma.$raw().user.findUnique({
        where: { id: currentUser.id },
        select: { first_name: true, last_name: true },
      });
      author_name = u ? `${u.first_name} ${u.last_name}`.trim() : "Admin";
    }

    const comment = await this.prisma.attendanceComment.create({
      data: {
        branch_id: currentBranchId(),
        group_id: payload.group_id,
        student_id: payload.student_id,
        date,
        author_id: currentUser.id,
        author_role: currentUser.role,
        author_name,
        text: payload.text.trim(),
      },
    });

    return {
      success: true,
      message: "Izoh saqlandi",
      data: { ...comment, date: payload.date },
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
            day_times: true,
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
      data: {
        isPresent: payload.isPresent,
        ...(payload.isPresent ? { excused: false } : { is_trial: false }),
        ...author,
      },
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