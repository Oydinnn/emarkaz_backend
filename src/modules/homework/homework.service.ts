import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { unlink } from "fs/promises";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { CreateHomeworkDto, UpdateHomeworkDto } from "./dto/create.dto";
import { DEFAULT_HOURS, LATE_PENALTY_PERCENT, effectiveDeadline, lateMinutes, nextLessonStart, penalizedGrade, plainText } from "./deadline";
import { HomeworkStatus, Role, Status } from "@prisma/client";
import { HomeworkResultDto } from "./dto/homework.result.dto";

@Injectable()
export class HomeworkService {
  constructor(private prisma: PrismaService) {}

  async getOwnHomework(lessonId: number, currentUser: { id: number }) {
    const myLessons = await this.prisma.homework.findMany({
      where: {
        lesson_id: lessonId,
      },
      select: {
        id: true,
        title: true,
        file: true,
        deadline: true,
        created_at: true,
        update_at: true,
        teachers: {
          select: {
            id: true,
            full_name: true,
            phone: true,
            photo: true,
          },
        },
        users: {
          select: {
            id: true,
            last_name: true,
            first_name: true,
            phone: true,
            photo: true,
          },
        },
      },
    });

    const homeworkFormated = myLessons.map((el) => {
      if (!el.teachers) {
        return {
          id: el.id,
          title: el.title,
          file: el.file,
          created_at: el.created_at,
          deadline: effectiveDeadline(el),
          update_at: el.update_at,
          user: el.users,
        };
      } else {
        return {
          id: el.id,
          title: el.title,
          file: el.file,
          created_at: el.created_at,
          deadline: effectiveDeadline(el),
          update_at: el.update_at,
          teacher: el.teachers,
        };
      }
    });

    return {
      success: true,
      data: homeworkFormated,
    };
  }

  async getAllHomework() {
    const homeworks = await this.prisma.homework.findMany();

    return {
      success: true,
      data: homeworks,
    };
  }

  async createHomework(
    payload: CreateHomeworkDto,
    currentUser: { id: number; role: Role },
    filename?: string,
  ) {
    const existLesson = await this.prisma.lesson.findFirst({
      where: {
        id: payload.lesson_id,
      },
      select: {
        groups: {
          select: {
            groupTeachers: {
              select: {
                teacher_id: true,
              },
            },
          },
        },
      },
    });

    if (!existLesson) {
      throw new NotFoundException("Lesson not fount with this id");
    }

    // if (currentUser.role == Role.TEACHER && existLesson.groups.teacher_id != currentUser.id) {
    //     throw new ForbiddenException("Is not your lesson")
    // }

    // ✅ ПРАВИЛЬНО - проверяем, входит ли текущий учитель в массив groupTeachers
    const isTeacherOfGroup = existLesson?.groups.groupTeachers.some(
      (gt) => gt.teacher_id === currentUser.id,
    );

    if (currentUser.role == Role.TEACHER && !isTeacherOfGroup) {
      throw new ForbiddenException("This lesson is not assigned to you");
    }

    const { deadline_mode, deadline: deadlineRaw, ...rest } = payload;
    const deadline = await this.resolveDeadline(payload.group_id, deadline_mode, deadlineRaw);

    await this.prisma.homework.create({
      data: {
        ...rest,
        title: rest.title.trim(),
        deadline,
        file: filename,
        teacher_id: currentUser.role == "TEACHER" ? currentUser.id : null,
        user_id: currentUser.role != "TEACHER" ? currentUser.id : null,
      },
    });

    return {
      success: true,
      message: "Homework recorded",
    };
  }

  async getGroupHomework(
    groupId: number,
    currentUser: { id: number; role: Role },
  ) {
    const group = await this.prisma.group.findFirst({
      where: {
        id: groupId,
      },
    });

    if (!group) {
      throw new NotFoundException("Group not found with this id");
    }

    const homeworks = await this.prisma.homework.findMany({
      where: {
        group_id: groupId,
      },
      orderBy: {
        created_at: "desc",
      },
      select: {
        id: true,
        title: true,
        file: true,
        deadline: true,
        created_at: true,
        lesson_id: true,
        lesson: {
          select: {
            id: true,
            topic: true,
            created_at: true,
          },
        },
        homeworkAnswerStudents: {
          select: {
            id: true,
            homeworkStatus: true,
          },
        },
      },
    });

    const existStudentInGroup = await this.prisma.studentGroup.count({
      where: {
        group_id: groupId,
        status: Status.active,
      },
    });

    const groupFormated = homeworks.map((el) => {
      const pendingCount = el.homeworkAnswerStudents.filter(
        (ans) => ans.homeworkStatus === HomeworkStatus.PENDING,
      ).length;

      const checkedCount = el.homeworkAnswerStudents.filter(
        (ans) => ans.homeworkStatus === HomeworkStatus.CHECKED,
      ).length;

      const deadline = effectiveDeadline(el);
      return {
        id: el.lesson?.id ?? el.lesson_id,
        topic: el.lesson?.topic ?? el.title,
        created_at: el.lesson?.created_at ?? el.created_at,
        deadline,
        homework_id: el.id,
        answers_count: el.homeworkAnswerStudents.length,
        homework: [
          {
            id: el.id,
            title: el.title,
            file: el.file,
            created_at: el.created_at,
            deadline,
            answers_count: el.homeworkAnswerStudents.length,
            student_count: existStudentInGroup,
            homeworkPending: pendingCount,
            homeworkAccepted: checkedCount,
          },
        ],
      };
    });

    return {
      success: true,
      data: {
        groupFormated,
        homeworkPending: 0, // Fallback/Compatibility with general summary if needed
        homeworkAccepted: 0,
        existStudentInGroup,
      },
    };
  }

  async getHomeworkResults(
    groupId: number,
    homeworkId: number,
    status?: HomeworkStatus,
  ) {
    const hwRow = await this.prisma.homework.findFirst({
      where: { id: homeworkId }, select: { deadline: true, created_at: true },
    });
    const due = hwRow ? effectiveDeadline(hwRow) : null;
    const late = (sent: Date) => (due ? lateMinutes(sent, due) : 0);
    if (status == HomeworkStatus.PENDING || status == HomeworkStatus.CHECKED) {
      const studentResults = await this.prisma.homeworkAnswerStudent.findMany({
        where: {
          homeworkStatus: status,
          homework_id: homeworkId,
        },
        orderBy: {
          created_at: "desc",
        },
        select: {
          created_at: true,
          students: {
            select: {
              id: true,
              full_name: true,
            },
          },
        },
      });

      return {
        success: true,
        data: studentResults.map((el) => ({
          ...el.students,
          sent_at: el.created_at,
          late_minutes: late(el.created_at),
          deadline: due,
        })),
      };
    } else if (
      status == HomeworkStatus.ACCEPTED ||
      status == HomeworkStatus.REJECTED
    ) {
      const studentResults = await this.prisma.homeworkResult.findMany({
        where: {
          homework_id: homeworkId,
          group_id: groupId,
          homeworkStatus: status,
        },
        orderBy: {
          created_at: "desc",
        },
        select: {
          homeworkAnswerStudent: {
            select: {
              created_at: true,
              students: {
                select: {
                  id: true,
                  full_name: true,
                },
              },
            },
          },
        },
      });

      return {
        success: true,
        data: studentResults.map((el) => ({
          ...el.homeworkAnswerStudent.students,
          sent_at: el.homeworkAnswerStudent.created_at,
          late_minutes: late(el.homeworkAnswerStudent.created_at),
          deadline: due,
        })),
      };
    }

    const studentIds = await this.prisma.studentGroup.findMany({
      where: {
        group_id: groupId,
        status: Status.active,
      },
      select: {
        student_id: true, 
          },
    });

    const allStudentIds = studentIds.map((el) => el.student_id);
    const topshirganTalabalar = await this.prisma.homeworkAnswerStudent.findMany({
      where: {
        homework_id: homeworkId,
      }     
    });

    let topshirganTalabalarIds = topshirganTalabalar.map((el) => el.student_id);
    const topshirmaganTalabalar = await this.prisma.studentGroup.findMany({
      where: {
        group_id: groupId,
        status: Status.active,
        student_id: {
          notIn: topshirganTalabalarIds,
        },
      },
      include: {
    students: {  // student modelini qo'shish
      select: {
        id: true,
        full_name: true,
      },
    },
  },
    });

    return {
      success: true,
      data: topshirmaganTalabalar.map((el) => el.students),
    };
  }

  async getGroupHomeworkStudentResult(
    groupId: number,
    homeworkId: number,
    studentId: number,
  ) {
    const studentResult = await this.prisma.homeworkAnswerStudent.findFirst({
      where: {
        homework_id: homeworkId,
        student_id: studentId,
      },
      select: {
        id: true,
        title: true,  
        file: true,
        created_at: true,
        students: {
          select: {
            id: true,
            full_name: true,
          },    
        },
      },
    });

    const homework = await this.prisma.homework.findFirst({
      where: {
        id: homeworkId,
      },
      select: {
        id: true,
        title: true,
        file: true,
        deadline: true,
        created_at: true,
      }
    });
    const homeworkDue = homework ? effectiveDeadline(homework) : null;

    const answer = await this.prisma.homeworkAnswerStudent.findFirst({
      where: {
        homework_id: homeworkId,
        student_id: studentId,
      },
      select: {
        homeworkStatus: true,
        homeworkResults: {
          orderBy: {
            created_at: "desc",
          },
          select: {
            id: true,
            grade: true,
            raw_grade: true,
            late_minutes: true,
            title: true,
            created_at: true,
            homeworkStatus: true,
            teachers: {
              select: {
                id: true,
                full_name: true,
              },
            },
            users: {
              select: {
                id: true,
                first_name: true,
                last_name: true,
              },
            },
          },
        },
      },
    });

    const statusLabelMap: Record<HomeworkStatus, string> = {
      [HomeworkStatus.PENDING]: "kutilmoqda",
      [HomeworkStatus.ACCEPTED]: "qabul qilingan",
      [HomeworkStatus.REJECTED]: "qaytarilgan",
      [HomeworkStatus.CHECKED]: "tekshirilgan",
    };

    let status = "berilmagan";
    const latestResult = answer?.homeworkResults?.[0] || null;
    if (answer) {
      const resultStatus = latestResult?.homeworkStatus;
      const currentStatus = resultStatus || answer.homeworkStatus;
      status = currentStatus ? statusLabelMap[currentStatus] || "berilmagan" : "kutilmoqda";
    }

    return {
      success: true,
      data: {
        ...(studentResult || {}),
        late_minutes: studentResult && homeworkDue ? lateMinutes(studentResult.created_at, homeworkDue) : 0,
        homework: homework ? { ...homework, deadline: homeworkDue } : homework,
        status,
        homeworkResult: latestResult,
      },
    };
  }


  async checkHomeworkResult(
    groupId: number,
    homeworkId: number,
    payload: HomeworkResultDto,
    currentUser: { id: number; role: Role },
  ) {
    const hw = await this.prisma.homework.findFirst({ where: { id: homeworkId, group_id: groupId } });
    if (!hw) {
      throw new NotFoundException("Uyga vazifa topilmadi yoki bu guruhga tegishli emas");
    }
    // Oldindan tekshiruv (tenant-filtrli klient): javob shu uyga vazifaga tegishli va shu filialniki
    const answer = await this.prisma.homeworkAnswerStudent.findFirst({
      where: { id: payload.homework_answer_id, homework_id: homeworkId },
    });
    if (!answer) {
      throw new NotFoundException("Javob topilmadi yoki bu uyga vazifaga tegishli emas");
    }

    // Bitta javobga bitta baho: bor bo'lsa yangilaymiz, yo'q bo'lsa yaratamiz
    const existing = await this.prisma.homeworkResult.findFirst({
      where: { homework_answer_id: payload.homework_answer_id },
      orderBy: { id: "desc" },
    });

    // Kechikkan javob: baho avtomatik 10% kamayadi (1 daqiqa kech ham). Qabul/qaytarish — ustoz qo'ygan baho bo'yicha
    const lateMin = lateMinutes(answer.created_at, effectiveDeadline(hw));
    const finalGrade = penalizedGrade(payload.grade, lateMin);
    const resultData = {
      homework_answer_id: payload.homework_answer_id,
      group_id: groupId,
      homework_id: homeworkId,
      grade: finalGrade,
      raw_grade: payload.grade,
      late_minutes: lateMin,
      title: payload.title,
      teacher_id: currentUser.role == Role.TEACHER ? currentUser.id : null,
      user_id: currentUser.role != Role.TEACHER ? currentUser.id : null,
      homeworkStatus: payload.grade >= 60 ? HomeworkStatus.ACCEPTED : HomeworkStatus.REJECTED,
    };

    // Natija, javob holati va uy ishi bonusi — bitta tranzaksiyada (xom klient: REFS yangi yozuvni ko'ra olmaydi)
    const branchId = currentBranchId();
    await this.prisma.$raw().$transaction(async (tx) => {
      if (existing) await tx.homeworkResult.update({ where: { id: existing.id }, data: resultData });
      else await tx.homeworkResult.create({ data: resultData });
      await tx.homeworkAnswerStudent.update({
        where: { id: payload.homework_answer_id },
        data: { homeworkStatus: HomeworkStatus.CHECKED },
      });
      // Uy ishi bonusi: faqat qabul qilingan (ustoz bahosi 60+) — olingan ball (−10% dan keyin) = bonus so'm.
      // Baho o'zgarsa to'g'rilanadi; qaytarilsa olib tashlanadi. Faqat shu vaqtdan keyin qo'yilgan baholarga
      const key = `hw:${payload.homework_answer_id}`;
      const old = await tx.bonusTransaction.findUnique({ where: { source_key: key } });
      const accepted = resultData.homeworkStatus === HomeworkStatus.ACCEPTED && finalGrade > 0;
      const note = `📝 Uy ishi: ${plainText(hw.title, 60)} — ${finalGrade} ball${lateMin > 0 ? " (kechikkan, −10%)" : ""}`;
      if (!accepted) {
        if (old) await tx.bonusTransaction.delete({ where: { id: old.id } });
      } else if (old) {
        if (old.amount !== finalGrade || old.note !== note) {
          await tx.bonusTransaction.update({ where: { id: old.id }, data: { amount: finalGrade, note } });
        }
      } else {
        await tx.bonusTransaction.create({
          data: {
            branch_id: branchId, student_id: answer.student_id, group_id: groupId, amount: finalGrade,
            kind: "HOMEWORK", source_key: key, note, created_by: currentUser.id,
          },
        });
      }
    });
    return {
      success: true,
      message: lateMin > 0
        ? `Baholandi: ${payload.grade} − ${LATE_PENALTY_PERCENT}% (kechikkan) = ${finalGrade}`
        : "Homework checked",
      data: { grade: finalGrade, raw_grade: payload.grade, late_minutes: lateMin },
    };
  }

  // ───────────── Muddat, tahrirlash, o'chirish ─────────────

  /** Muddatni hisoblaydi: 24h (standart), 48h, keyingi dars yoki qo'lda kiritilgan sana */
  private async resolveDeadline(groupId: number, mode?: string, raw?: string, from = new Date()): Promise<Date> {
    const hours = (h: number) => new Date(from.getTime() + h * 3600_000);
    if (mode === "custom" || (!mode && raw)) {
      if (!raw) throw new BadRequestException("Muddat sanasini kiriting");
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) throw new BadRequestException("Muddat sanasi noto'g'ri");
      if (d.getTime() < Date.now() + 10 * 60_000) throw new BadRequestException("Muddat kamida 10 daqiqadan keyin bo'lsin");
      if (d.getTime() > Date.now() + 60 * 24 * 3600_000) throw new BadRequestException("Muddat 60 kundan oshmasin");
      return d;
    }
    if (mode === "48h") return hours(48);
    if (mode === "next_lesson") {
      const group = await this.prisma.group.findFirst({
        where: { id: groupId }, select: { week_day: true, start_time: true, day_times: true },
      });
      if (!group) throw new NotFoundException("Guruh topilmadi");
      const next = nextLessonStart(group as any);
      if (!next) throw new BadRequestException("Keyingi dars topilmadi. Muddatni qo'lda tanlang");
      return next;
    }
    return hours(DEFAULT_HOURS);
  }

  private async loadForEdit(homeworkId: number, currentUser: { id: number; role: Role }) {
    const hw = await this.prisma.homework.findFirst({
      where: { id: homeworkId },
      select: {
        id: true, title: true, file: true, deadline: true, created_at: true, group_id: true, lesson_id: true,
        groups: { select: { groupTeachers: { where: { status: Status.active }, select: { teacher_id: true } } } },
        _count: { select: { homeworkAnswerStudents: true } },
      },
    });
    if (!hw) throw new NotFoundException("Uyga vazifa topilmadi");
    if (currentUser.role === Role.TEACHER && !hw.groups.groupTeachers.some((g) => g.teacher_id === currentUser.id)) {
      throw new ForbiddenException("Bu guruh sizga biriktirilmagan");
    }
    return hw;
  }

  private async audit(currentUser: { id: number; role: Role }, action: string, id: number, before: unknown, after: unknown) {
    await this.prisma.$raw().auditLog.create({
      data: {
        branch_id: currentBranchId(), actor_id: currentUser.id, actor_role: currentUser.role, action,
        entity: "Homework", entity_id: id, before: (before ?? undefined) as any, after: (after ?? undefined) as any,
      },
    });
  }

  async updateHomework(
    homeworkId: number,
    payload: UpdateHomeworkDto,
    currentUser: { id: number; role: Role },
    filename?: string,
  ) {
    const hw = await this.loadForEdit(homeworkId, currentUser);
    const data: { title?: string; deadline?: Date; file?: string | null } = {};
    if (payload.title !== undefined) data.title = payload.title.trim();
    if (payload.deadline_mode || payload.deadline) {
      data.deadline = await this.resolveDeadline(hw.group_id, payload.deadline_mode, payload.deadline);
    }
    if (filename) data.file = filename;
    else if (payload.remove_file === "true") data.file = null;
    if (!Object.keys(data).length) throw new BadRequestException("O'zgartirish yo'q");

    await this.prisma.homework.update({ where: { id: homeworkId }, data });
    // eski faylni diskdan o'chiramiz (almashtirilgan yoki olib tashlangan bo'lsa)
    if (hw.file && data.file !== undefined && data.file !== hw.file) {
      await unlink(`./src/uploads/files/${hw.file}`).catch(() => {});
    }
    await this.audit(currentUser, "homework.update", homeworkId,
      { title: hw.title, deadline: effectiveDeadline(hw), file: hw.file },
      { ...data });
    return { success: true, message: "Uyga vazifa saqlandi" };
  }

  async deleteHomework(homeworkId: number, currentUser: { id: number; role: Role }) {
    const hw = await this.loadForEdit(homeworkId, currentUser);
    if (hw._count.homeworkAnswerStudents > 0) {
      throw new BadRequestException("Bu vazifaga javob yuborilgan, o'chirib bo'lmaydi. Tahrirlash mumkin");
    }
    await this.prisma.homework.delete({ where: { id: homeworkId } });
    if (hw.file) await unlink(`./src/uploads/files/${hw.file}`).catch(() => {});
    await this.audit(currentUser, "homework.delete", homeworkId,
      { title: hw.title, lesson_id: hw.lesson_id, group_id: hw.group_id, file: hw.file }, null);
    return { success: true, message: "Uyga vazifa o'chirildi" };
  }
}
