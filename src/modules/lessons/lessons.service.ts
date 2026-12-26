import { effectiveDeadline, lateMinutes, plainText } from "src/modules/homework/deadline";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { CreateLessonDto } from "./dto/create.lesson.dto";
import { Role, Status } from "@prisma/client";
import { assertWithinLessonTime, lessonDateValue, tashkentDateKey } from "src/common/utils/lesson-time";
import { retryOnUniqueViolation } from "src/common/utils/unique-retry";

@Injectable()
export class LessonsService {
  constructor(private prisma: PrismaService) {}


  async getLessonHomeworks(groupId: number, lessonId: number, currentUser: { id: number }, homeworkId?: number) {
    const existStudent = await this.prisma.studentGroup.findFirst({
      where: {
        student_id: currentUser.id,
        group_id: groupId,  
      },
    });
    if (!existStudent) {
      throw new NotFoundException("You are not a student of this group");
    } 

    const existLesson = await this.prisma.lesson.findFirst({
      where: {
        id: lessonId,
        group_id: groupId,
        status: Status.active,
      },
    });

    if (!existLesson) {
      throw new NotFoundException("Lesson not found with this id");
    } 

    const lessonHomeworks = (await this.prisma.homework.findMany({
      where: {
        lesson_id: lessonId,
        group_id: groupId,
      },
      select: {
        id: true,
        title: true,
        file: true,
        deadline: true,
        created_at: true,
      },
      orderBy: { created_at: "asc" },
    })).map((h) => ({ ...h, deadline: effectiveDeadline(h) }));

    if(!lessonHomeworks.length){
      return {
        success: true,
        data: [],
      };
    } 

    // Bir darsda bir nechta vazifa bo'lishi mumkin: ro'yxat (javob berilganmi) + tanlangani
    const myAnswers = await this.prisma.homeworkAnswerStudent.findMany({
      where: { student_id: currentUser.id, homework_id: { in: lessonHomeworks.map((h) => h.id) } },
      select: { homework_id: true },
    });
    const answeredIds = new Set(myAnswers.map((a) => a.homework_id));
    const all_homeworks = lessonHomeworks.map((h, i) => ({
      id: h.id, index: i + 1, title: plainText(h.title, 60), deadline: h.deadline, answered: answeredIds.has(h.id),
    }));
    const selected = lessonHomeworks.find((h) => h.id === homeworkId) ?? lessonHomeworks[0];

    const studentHomeworkAnswerRaw = await this.prisma.homeworkAnswerStudent.findFirst({
      where: {
        student_id: currentUser.id,
        homework_id: selected.id,
      },
      select: {
        id: true,
        file: true,
        title: true,
        created_at: true,
      },
    });
    const studentHomeworkAnswer = studentHomeworkAnswerRaw
      ? { ...studentHomeworkAnswerRaw, late_minutes: lateMinutes(studentHomeworkAnswerRaw.created_at, selected.deadline) }
      : null;

    if(!studentHomeworkAnswer){
      return {
        success: true,
        data: {
          homework: selected,
          all_homeworks,
          studentAnswer: null,
          homeworkResult: null
        },
      };
      
    }

    const homeworkResult = await this.prisma.homeworkResult.findFirst({
      where: {
        homework_answer_id: studentHomeworkAnswer.id,
      },
      select: { 
        id: true,
        grade: true,
        raw_grade: true,
        late_minutes: true,
        title: true,
        created_at: true,
        teachers: {
          select: {
            full_name: true
          }
        },
        users: {
          select: {
            first_name: true,
            last_name: true,
          }
        }
       },
    });

    if(!homeworkResult){
      return {
        success: true,
        data: {
          homework: selected,
          all_homeworks,
          studentAnswer: studentHomeworkAnswer,
        },
      };

  }else{
      return {
        success: true,
        data: {
          homework: selected,
          all_homeworks,
          studentAnswer: studentHomeworkAnswer,
          homeworkResult: homeworkResult
          },
        };
    }
  }



  async getLessonVideos(groupId: number, lessonId: number, currentUser: { id: number }) {
    const existStudent = await this.prisma.studentGroup.findFirst({
      where: { student_id: currentUser.id, group_id: groupId, status: "active" },
    });
    if (!existStudent) {
      throw new NotFoundException("You are not a student of this group");
    }

    const existLesson = await this.prisma.lesson.findFirst({
      where: {
        id: lessonId,
        group_id: groupId,
        status: Status.active,
      },
    });

    if (!existLesson) {
      throw new NotFoundException("Lesson not found with this id");
    }

    const lessonVideos = await this.prisma.lessonVideo.findMany({
      where: {
        lesson_id: lessonId,
      },
      select: {
        id: true,
        video_url: true,
        originalname: true,
        created_at: true,
      },

    });
    return {
      success: true,
      data: lessonVideos,
    };
  }

  async getMyGroupLessons(groupId: number, currentUser: { id: number }) {
    const existGroup = await this.prisma.group.findFirst({
      where: {
        id: groupId,
        status: Status.active,
      },
    });

    if (!existGroup) {
      throw new NotFoundException("Group not found with this id");
    }

  

    const groupLessons = await this.prisma.lesson.findMany({
      where: {
        group_id: groupId,
        status: Status.active,
      },
      select: {
        id: true,
        topic: true,
        created_at: true,
      },
      orderBy: {
        created_at: "desc",
      },
    });

    return {
      success: true,
      data: groupLessons,
    };
  }

  async getAllLessons() {
    const lessons = await this.prisma.lesson.findMany({
      where: { status: "active" },
      orderBy: {
        created_at: "desc",
      },
    });

    return {
      success: true,
      data: lessons,
    };
  }

  async createLesson(
    payload: CreateLessonDto,
    currentUser: { id: number; role: Role },
  ) {
    if (payload.group_id == null) {
      throw new BadRequestException("group_id majburiy");
    }
    const groupId = payload.group_id;

    const existGroup = await this.prisma.group.findFirst({
      where: { id: groupId, status: Status.active },
      select: {
        start_time: true,
        day_times: true,
        week_day: true,
        courses: { select: { duration_hours: true } },
        groupTeachers: { select: { teacher_id: true } },
      },
    });
    if (!existGroup) {
      throw new NotFoundException("Group not found with this id");
    }

    const isTeacher = currentUser.role === Role.TEACHER;
    if (
      isTeacher &&
      !existGroup.groupTeachers.some((gt) => gt.teacher_id === currentUser.id)
    ) {
      throw new ForbiddenException("This lesson is not assigned to you");
    }

    const attendances = payload.attendances ?? [];

    // Teacher yo'qlamani faqat dars vaqtida qila oladi (admin/superadmin cheklovsiz)
    if (isTeacher && attendances.length) {
      assertWithinLessonTime(existGroup);
    }

    const ids = attendances.map((a) => a.student_id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException("O'quvchi ro'yxatda takrorlangan");
    }
    if (ids.length) {
      const found = await this.prisma.studentGroup.count({
        where: { group_id: groupId, student_id: { in: ids }, status: Status.active },
      });
      if (found !== ids.length) {
        throw new ForbiddenException("Talaba bu guruhda faol emas");
      }
    }

    // Bugungi kun (Asia/Tashkent): bir kunga bitta dars
    const dateKey = tashkentDateKey(new Date());
    const startOfDay = new Date(`${dateKey}T00:00:00.000+05:00`);
    const lessonDate = lessonDateValue(dateKey);

    // Asosiy admin bekor qilgan kunda dars va yo'qlama bo'lmaydi
    const cancelled = await this.prisma.lessonCancel.findFirst({
      where: { group_id: groupId, date: lessonDate },
      select: { reason: true },
    });
    if (cancelled) {
      throw new BadRequestException(`Bugun dars bekor qilingan: ${cancelled.reason}`);
    }

    const author = {
      teacher_id: isTeacher ? currentUser.id : null,
      user_id: isTeacher ? null : currentUser.id,
    };
    const lessonData = { topic: payload.topic, description: payload.description };

    // Guruh va talabalar yuqorida tekshirilgan
    // Bir kunga bitta dars: UNIQUE(group_id, lesson_date). Parallel so'rovda P2002 -> qayta urinish.
    const isNew = await retryOnUniqueViolation(() =>
      this.prisma.$raw().$transaction(async (tx) => {
        const existing = await tx.lesson.findUnique({
          where: { group_id_lesson_date: { group_id: groupId, lesson_date: lessonDate } },
        });

        const lesson = existing
          ? await tx.lesson.update({ where: { id: existing.id }, data: lessonData })
          : await tx.lesson.create({
              data: {
                ...lessonData,
                ...author,
                group_id: groupId,
                lesson_date: lessonDate,
                created_at: startOfDay,
              },
            });

        if (ids.length) {
          await tx.attendance.deleteMany({
            where: { lesson_id: lesson.id, student_id: { in: ids } },
          });
          await tx.attendance.createMany({
            data: attendances.map((a) => ({
              ...author,
              lesson_id: lesson.id,
              student_id: a.student_id,
              isPresent: a.isPresent,
              created_at: startOfDay,
            })),
          });
        }
        return !existing;
      }),
    );

    return {
      success: true,
      message: isNew ? "Lesson created" : "Lesson updated",
    };
  }
}