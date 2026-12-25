import { effectiveDeadline } from "src/modules/homework/deadline";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { CreateGroupDto } from "./dto/create.dto";
import { GroupStatus, HomeworkStatus, Prisma, Role, Status } from "@prisma/client";
import { filterDto } from "./dto/search";
import { UpdateGroupDto } from "./dto/update.dto";
import { CreateLessonDto } from "../lessons/dto/create.lesson.dto";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { assertWithinLessonTime, lessonDateValue, tashkentDateKey, tashkentNow, timeForDay } from "src/common/utils/lesson-time";
import { retryOnUniqueViolation } from "src/common/utils/unique-retry";
import { TelegramService, tgEscape } from "src/common/telegram/telegram.service";
import { FinanceService } from "../finance/finance.service";
import { BonusService } from "../bonus/bonus.service";


import { assertGroupRules, normalizeDayTimes } from "./group-checks";

@Injectable()
export class GroupsService {
  constructor(
    private prisma: PrismaService,
    private telegram: TelegramService,
    private finance: FinanceService,
    private bonus: BonusService,
  ) {}


  async getLessonsByGroupId(groupId: number, userId: number) {
    const existsStudent = await this.prisma.studentGroup.findFirst({
      where: {
        group_id: groupId,
        student_id: userId,
        status: Status.active,
      },
    });
    if (!existsStudent) {
      throw new NotFoundException("Group not found with this id");
    }
    const lessons = await this.prisma.lesson.findMany({
      where: {
        group_id: groupId,
        status: Status.active,
      },
      select: {
        id: true,
        topic: true,
        created_at: true,
        _count: {
          select: {
            lessonVideos: true,
          },
        },
        homework: {
          select: {
            id: true,
          },
        },
      },
    });

    return lessons.map((lesson) => ({
      id: lesson.id,
      topic: lesson.topic,
      created_at: lesson.created_at,
      homework_id: lesson.homework[0]?.id ? lesson.homework[0].id : null, // Har bir dars uchun bitta homework bor deb taxmin qilamiz
      videoCount: lesson._count.lessonVideos || 0, // Har bir dars uchun video soni
    }));
  }


  async getLessons(groupId: number, userId: number) {
    const existGroup = await this.prisma.studentGroup.findFirst({
      where: {
        group_id: groupId,
        student_id: userId,
      },
    });
    if (!existGroup) {
      throw new NotFoundException("Group not found with this id");
    }
    let lessons: any = await this.prisma.lesson.findMany({
      where: {
        group_id: groupId,
        status: Status.active,
      },
      select: {
        id: true,
        topic: true,
        created_at: true,
        _count: {
          select: {
            lessonVideos: true,
          },
        },
        homework: {
          select: {
            lesson_id: true,
            deadline: true,
            created_at: true,
            homeworkAnswerStudents: {
              where: {
                student_id: userId,
              },
              select: {
                homeworkStatus: true,
                homeworkResults: {
                  select: {
                    homeworkStatus: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    lessons = lessons.map((lesson) => {
      if (lesson.homework.length === 0) {
        return { ...lesson, status: "berilmagan" };
      }
      const answer = lesson.homework[0]?.homeworkAnswerStudents?.[0];
      if (!answer) {
        return { ...lesson, status: "bajarilmagan" };
      }
      if (answer.homeworkStatus === HomeworkStatus.PENDING) {
        return { ...lesson, status: "kutilmoqda" };
      }
      const result = answer.homeworkResults?.[0];
      if (result?.homeworkStatus === HomeworkStatus.ACCEPTED) {
        return { ...lesson, status: "bajarilgan" };
      }
      if (result?.homeworkStatus === HomeworkStatus.REJECTED) {
        return { ...lesson, status: "qaytarilgan" };
      }
      return { ...lesson, status: "bajarilmagan" };
    });

    return lessons.map((lesson) => ({
      id: lesson?.id,
      topic: lesson?.topic,
      created_at: lesson?.created_at,
      status: lesson?.status,
      // Uyga vazifa muddati (ustoz belgilagan; eski vazifalarda berilgan vaqt + 48 soat)
      deadline: lesson?.homework?.[0] ? effectiveDeadline(lesson.homework[0]) : null,
      videoCount: lesson?._count?.lessonVideos,
    }));
  }

  async getGroupOne(groupId: number) {
    const existGroup = await this.prisma.group.findFirst({
      where: {
        id: groupId,
        status: Status.active,
      },
    });

    if (!existGroup) {
      throw new NotFoundException("Group not found with this id");
    }

    const groupStudents = await this.prisma.studentGroup.findMany({
      where: {
        group_id: groupId,
        status: Status.active,
      },
      select: {
        students: {
          select: {
            id: true,
            full_name: true,
            phone: true,
            photo: true,
            birth_date: true,
            created_at: true,
          },
        },
      },
    });

    const dataFormatter = groupStudents.map((el) => el.students);

    return {
      success: true,
      data: dataFormatter,
    };
  }

  async getAllGroups(search: filterDto) {
    const { groupName, max_student, status } = search;
    let searchWhere = {};

    if (status) {
      searchWhere["status"] = status;
    } else {
      searchWhere["status"] = "active"; // default
    }

    if (groupName) searchWhere["name"] = groupName;
    if (max_student) searchWhere["max_student"] = +max_student;

    const groups = await this.prisma.group.findMany({
      where: searchWhere,
      select: {
        id: true,
        name: true,
        max_student: true,
        start_date: true,
        start_time: true,
        day_times: true,
        week_day: true,
        status: true,
        description: true,
        courses: {
          select: {
            id: true,
            name: true,
            duration_month: true, // Kurs necha oy davom etishi
            duration_hours: true, // Jami dars soatlari
            price: true,
            billing_type: true, // MONTHLY | PACKAGE (To'lovlar sahifasi uchun)
            package_lessons: true,
          },
        },
        rooms: {
          select: {
            id: true,
            name: true,
          },
        },
        groupTeachers: {
          select: {
            teacher: {
              select: {
                id: true,
                full_name: true,
              },
            },
          },
        },
        studentGroups: {
          where: { status: Status.active },
          select: {
            students: {
              select: {
                _count: true,
                id: true,
                full_name: true,
              },
            },
          },
        },
      },
    });

    const dataFormatter = groups.map((el) => ({
      id: el.id,
      name: el.name,
      max_student: el.max_student,
      start_date: el.start_date,
      start_time: el.start_time,
      day_times: el.day_times ?? null,
      weekDay: el.week_day,
      status: el.status,
      description: el.description,
      course_id: el.courses?.id,
      room_id: el.rooms?.id,
      course: el.courses?.name || "Noma'lum",
      course_duration_month: el.courses?.duration_month || 0,
      course_duration_hours: el.courses?.duration_hours || 0,
      // To'lovlar sahifasi: oylik yoki paket kurs
      course_price: Number(el.courses?.price ?? 0),
      course_billing_type: el.courses?.billing_type ?? "MONTHLY",
      course_package_lessons: el.courses?.package_lessons ?? null,
      room: el.rooms?.name || "Noma'lum",
      teachers: el.groupTeachers?.map((gt) => gt.teacher) || [],
      students: el.studentGroups?.map((sg) => sg.students) || [],
      student_count: el.studentGroups?.length || 0,
    }));

    return {
      success: true,
      data: dataFormatter,
    };
  }

  async getGroupById(groupId: number, actor?: { id: number; role: string }) {
    // Barcha kerakli ma'lumotlarni bitta so'rovda olamiz
    const group = await this.prisma.group.findFirst({
      where: { id: groupId },
      select: {
        id: true,
        name: true, // Guruh nomi (sarlavhada ko'rsatiladi)
        status: true, // Guruh holati
        studentGroups: {
          where: { status: Status.active },
          select: {
            created_at: true,
            billing_from: true,
            students: {
              select: {
                id: true,
                full_name: true,
                // Kelmagan talabaga qo'ng'iroq qilish uchun (faqat admin va shu guruh ustoziga)
                phone: true,
                extra_phone: true,
                parent_full_name: true,
                parent_phone: true,
                parent_relation: true,
                parent2_full_name: true,
                parent2_phone: true,
                parent2_relation: true,
              },
            },
          },
        },
        start_date: true, // Boshlanish sanasi
        start_time: true, // Dars boshlanish vaqti
        day_times: true, // Kunlarga qarab boshqa vaqt
        week_day: true, // Hafta dars kunlari (["MONDAY","WEDNESDAY"...])
        max_student: true, // Maksimal talabalar
        description: true,
        // O'qituvchilar — photo bilan
        groupTeachers: {
          // where: { status: Status.active },
          select: {
            teacher: {
              select: {
                id: true,
                full_name: true,
                phone: true,
                photo: true, // O'qituvchi rasmi URL
              },
            },
          },
        },
        // Kurs — nomi va davomiyligi
        courses: {
          select: { id: true, name: true, duration_month: true, duration_hours: true, billing_type: true, allow_extra_lessons: true },
        },
        // Xona — nomi va sig'imi
        rooms: {
          select: { id: true, name: true, capacity: true },
        },
        // Filial nomi (dars sahifasida ko'rsatiladi)
        branch: {
          select: { name: true },
        },
      },
    });

    if (!group) {
      throw new NotFoundException("Bunday guruh topilmadi.");
    }

    // Faol talabalar sonini hisoblaymiz
    const studentCount = await this.prisma.studentGroup.count({
      where: { group_id: groupId, status: Status.active },
    });

    // O'rtacha yosh — birth_date dan hisoblash
    const ageResult = await this.prisma.$queryRaw<{ avg_age: number }[]>`
      SELECT AVG(EXTRACT(YEAR FROM AGE(CURRENT_DATE, s.birth_date))) as avg_age
      FROM "Student" s
      INNER JOIN "StudentGroup" sg ON s.id = sg.student_id
      WHERE sg.group_id = ${groupId} AND sg.status = 'active'
    `;

    return {
      success: true,
      data: {
        id: group.id,
        name: group.name,
        status: group.status,
        start_date: group.start_date,
        start_time: group.start_time,
        day_times: group.day_times ?? null,
        week_day: group.week_day, // Frontend dars jadvali uchun
        max_student: group.max_student,
        description: group.description,
        teachers: group.groupTeachers?.map((gt) => gt.teacher) || [],
        students: await this.studentContacts(groupId, actor, await this.withJoinInfo(group.studentGroups ?? [])),
        course: group.courses, // {id, name, duration_month}
        course_duration_month: group.courses?.duration_month || 0,
        course_duration_hours: group.courses?.duration_hours || 0,
        room: group.rooms?.name || null, // Xona nomi (string)
        room_capacity: group.rooms?.capacity || null,
        branch: group.branch?.name || null, // Filial nomi
        student_count: studentCount,
        students_avg_age: Number(ageResult[0]?.avg_age || 0).toFixed(1),
      },
    };
  }

  async createGroup(payload: CreateGroupDto) {
    const existGroup = await this.prisma.group.findFirst({
      where: { name: payload.name },
    });
    if (existGroup) {
      throw new ConflictException("Bunday nomli guruh allaqachon mavjud.");
    }

    const teacherIds = Array.from(new Set<number>(payload.teachers ?? []));
    const studentIds = Array.from(new Set<number>(payload.students ?? []));
    await this.assertMembers(teacherIds, studentIds);
    const dayTimes = normalizeDayTimes(payload.day_times, payload.week_day as string[], payload.start_time);

    await assertGroupRules(
      this.prisma,
      {
        room_id: payload.room_id,
        course_id: payload.course_id,
        start_date: new Date(payload.start_date),
        start_time: payload.start_time,
        day_times: dayTimes,
        week_day: payload.week_day as string[],
        max_student: payload.max_student,
        teacherIds,
        studentIds,
      },
      {
        schedule: true,
        room: true,
        limit: true,
        addedTeacherIds: teacherIds,
        addedStudentIds: studentIds,
      },
      payload.force,
    );

    const newGroup = await this.prisma.group.create({
      data: {
        name: payload.name,
        description: payload.description,
        course_id: payload.course_id,
        room_id: payload.room_id,
        start_time: payload.start_time,
        day_times: dayTimes ?? Prisma.DbNull,
        max_student: payload.max_student,
        week_day: payload.week_day as string[],
        start_date: new Date(payload.start_date),
        branch_id: currentBranchId(),
        groupTeachers: teacherIds.length
          ? { create: teacherIds.map((teacher_id) => ({ teacher_id })) }
          : undefined,
        studentGroups: studentIds.length
          ? { create: studentIds.map((student_id) => ({ student_id })) }
          : undefined,
      },
    });

    return {
      success: true,
      message: "Guruh muvaffaqiyatli yaratildi",
      data: newGroup,
    };
  }

  // O'qituvchi va talabalar mavjudligi hamda shu filialga tegishliligi
  private async assertMembers(teacherIds: number[], studentIds: number[]) {
    if (teacherIds.length) {
      const found = await this.prisma.teacher.count({ where: { id: { in: teacherIds } } });
      if (found !== teacherIds.length) {
        throw new ForbiddenException("O'qituvchi topilmadi yoki boshqa filialga tegishli");
      }
    }
    if (studentIds.length) {
      const found = await this.prisma.student.count({ where: { id: { in: studentIds } } });
      if (found !== studentIds.length) {
        throw new ForbiddenException("Talaba topilmadi yoki boshqa filialga tegishli");
      }
    }
  }

  /** Tahrirdan keyingi kunlar vaqti (berilmagan bo'lsa eskisi, yangi kunlar/asosiy vaqt bo'yicha tozalanadi) */
  private nextDayTimes(
    group: { start_time: string; week_day: string[]; day_times: unknown },
    payload: UpdateGroupDto,
  ) {
    const source =
      payload.day_times !== undefined
        ? payload.day_times
        : (group.day_times as Record<string, string> | null);
    return normalizeDayTimes(
      source,
      (payload.week_day as string[] | undefined) ?? group.week_day,
      payload.start_time ?? group.start_time,
    );
  }

  // Tahrirlash va qayta faollashtirish uchun umumiy tekshiruv
  private async checkGroupChange(id: number, payload: UpdateGroupDto) {
    const group = await this.prisma.group.findFirst({
      where: { id },
      include: {
        groupTeachers: { select: { teacher_id: true } },
        studentGroups: { where: { status: Status.active }, select: { student_id: true } },
      },
    });
    if (!group) throw new NotFoundException(`Guruh topilmadi (id: ${id})`);

    const oldTeachers = group.groupTeachers.map((t) => t.teacher_id);
    const oldStudents = group.studentGroups.map((s) => s.student_id);
    const teacherIds = payload.teachers ? Array.from(new Set(payload.teachers)) : oldTeachers;
    const studentIds = payload.students ? Array.from(new Set(payload.students)) : oldStudents;
    await this.assertMembers(payload.teachers ? teacherIds : [], payload.students ? studentIds : []);

    // Nofaol (arxiv) guruh jadvali hech kimga xalaqit bermaydi
    const nextStatus = payload.status ?? group.status;
    if (nextStatus !== GroupStatus.active) return;
    const activating = group.status !== GroupStatus.active;

    const next = {
      id,
      room_id: payload.room_id ?? group.room_id,
      course_id: payload.course_id ?? group.course_id,
      start_date: payload.start_date ? new Date(payload.start_date) : group.start_date,
      start_time: payload.start_time ?? group.start_time,
      day_times: this.nextDayTimes(group, payload),
      week_day: (payload.week_day as string[] | undefined) ?? group.week_day,
      max_student: payload.max_student ?? group.max_student,
      teacherIds,
      studentIds,
    };
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const roomChanged = activating || next.room_id !== group.room_id;
    const schedule =
      roomChanged ||
      next.course_id !== group.course_id ||
      next.start_time !== group.start_time ||
      JSON.stringify(next.day_times) !== JSON.stringify(group.day_times ?? null) ||
      day(next.start_date) !== day(group.start_date) ||
      [...next.week_day].sort().join() !== [...group.week_day].sort().join();

    await assertGroupRules(
      this.prisma,
      next,
      {
        schedule,
        room: roomChanged,
        limit: activating || next.max_student !== group.max_student,
        addedTeacherIds: teacherIds.filter((t) => !oldTeachers.includes(t)),
        addedStudentIds: studentIds.filter((s) => !oldStudents.includes(s)),
      },
      payload.force,
    );
  }

  async updateGroup(id: number, payload: UpdateGroupDto) {
    await this.checkGroupChange(id, payload);

    const { teachers, students, force, day_times: _dayTimes, ...rest } = payload;
    // Kunlar vaqti: kun yoki asosiy vaqt o'zgarsa ham qayta tozalanadi
    let dayTimesData: Record<string, string> | typeof Prisma.DbNull | undefined;
    if (payload.day_times !== undefined || payload.week_day || payload.start_time) {
      const current = await this.prisma.group.findFirst({
        where: { id }, select: { start_time: true, week_day: true, day_times: true },
      });
      if (current) dayTimesData = this.nextDayTimes(current, payload) ?? Prisma.DbNull;
    }
    if (rest.name) {
      const sameName = await this.prisma.group.findFirst({
        where: { name: rest.name, id: { not: id } },
      });
      if (sameName) throw new ConflictException("Bunday nomli guruh allaqachon mavjud.");
    }
    if (rest.start_date) {
      rest.start_date = new Date(rest.start_date).toISOString();
    }

    // Guruh, o'qituvchi va talabalar yuqorida tekshirilgan
    await this.prisma.$raw().$transaction(async (tx) => {
      await tx.group.update({
        where: { id },
        data: { ...rest, ...(dayTimesData !== undefined ? { day_times: dayTimesData } : {}) },
      });

      if (Array.isArray(teachers)) {
        await tx.groupTeacher.deleteMany({
          where: { group_id: id, teacher_id: { notIn: teachers } },
        });
        await tx.groupTeacher.createMany({
          data: teachers.map((teacher_id) => ({ group_id: id, teacher_id })),
          skipDuplicates: true,
        });
      }

      // Olib tashlangan o'quvchi o'chirilmaydi, arxivlanadi (qarzi va tarixi saqlanadi)
      if (Array.isArray(students)) {
        const now = new Date();
        await tx.studentGroup.updateMany({
          where: { group_id: id, status: Status.active, student_id: { notIn: students } },
          data: { status: Status.inactive, left_at: now, left_reason: null, update_at: now },
        });
        await tx.studentGroup.updateMany({
          where: { group_id: id, student_id: { in: students }, status: { not: Status.active } },
          data: { status: Status.active, left_at: null, left_reason: null, update_at: now },
        });
        await tx.studentGroup.createMany({
          data: students.map((student_id) => ({ group_id: id, student_id })),
          skipDuplicates: true,
        });
      }
    });

    return { success: true, message: "Guruh yangilandi" };
  }

  /** Telefonlar faqat admin va shu guruhning ustoziga ko'rinadi */
  private async studentContacts<T extends Record<string, any>>(
    groupId: number,
    actor: { id: number; role: string } | undefined,
    rows: T[],
  ) {
    let allowed = !!actor && actor.role !== "TEACHER";
    if (actor?.role === "TEACHER") {
      allowed = !!(await this.prisma.groupTeacher.findFirst({
        where: { group_id: groupId, teacher_id: actor.id, status: Status.active },
        select: { id: true },
      }));
    }
    if (allowed) return rows;
    return rows.map(
      ({
        phone, extra_phone, parent_full_name, parent_phone, parent_relation,
        parent2_full_name, parent2_phone, parent2_relation, ...rest
      }) => rest,
    );
  }

  /**
   * Talabalarga qo'shilgan sana ("YYYY-MM-DD", Toshkent), hisob boshlanadigan oy
   * va qaysi guruhdan o'tkazilgani (o'tkazishda eski a'zolik left_at = yangi created_at).
   */
  private async withJoinInfo<T extends { id: number }>(
    rows: { created_at: Date; billing_from: string | null; students: T }[],
  ) {
    const ids = rows.map((r) => r.students.id);
    const left = ids.length
      ? await this.prisma.studentGroup.findMany({
          where: { student_id: { in: ids }, status: Status.inactive, left_at: { not: null } },
          select: { student_id: true, left_at: true, groups: { select: { name: true } } },
        })
      : [];
    return rows.map((r) => {
      const from = left.find(
        (l) => l.student_id === r.students.id && l.left_at!.getTime() === r.created_at.getTime(),
      );
      return {
        ...r.students,
        joined_at: tashkentDateKey(r.created_at),
        billing_from: r.billing_from,
        transferred_from: from?.groups.name ?? null,
      };
    });
  }

  /**
   * Talabaning guruhga haqiqiy qo'shilgan sanasini o'zgartirish (admin).
   * Orqaga: guruh boshlanishidan oldin emas. Oldinga: o'sha kungacha "keldi" bo'lsa ruxsat yo'q,
   * "kelmadi" yozuvlari o'chiriladi (talaba hali guruhda bo'lmagan). O'tkazilgan talabada o'zgarmaydi.
   */
  async setJoinedAt(groupId: number, studentId: number, date: string, actor: { id: number; role: string }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
      throw new BadRequestException("Sana YYYY-MM-DD formatida bo'lishi kerak");
    }
    const member = await this.prisma.studentGroup.findFirst({
      where: { group_id: groupId, student_id: studentId, status: Status.active },
      include: { groups: { select: { start_date: true } } },
    });
    if (!member) throw new NotFoundException("Talaba bu guruhda faol emas");

    const today = tashkentDateKey(new Date());
    const startKey = tashkentDateKey(member.groups.start_date);
    const oldKey = tashkentDateKey(member.created_at);
    if (date > today) throw new BadRequestException("Kelajakdagi sana bo'lishi mumkin emas");
    if (date < startKey) {
      throw new BadRequestException(`Guruh ${startKey.split("-").reverse().join(".")} dan boshlangan, undan oldin bo'lmaydi`);
    }
    if (date === oldKey) return { success: true, message: "O'zgarish yo'q" };

    const transferred = await this.prisma.studentGroup.findFirst({
      where: { student_id: studentId, status: Status.inactive, left_at: member.created_at },
      select: { id: true },
    });
    if (transferred) {
      throw new BadRequestException("Boshqa guruhdan o'tkazilgan talabaning qo'shilgan sanasi o'zgartirilmaydi");
    }

    const newCreated = new Date(`${date}T00:00:00.000+05:00`);
    // Yangi sanadan oldingi yo'qlama yozuvlari
    const before = await this.prisma.attendance.findMany({
      where: { student_id: studentId, lesson: { group_id: groupId, created_at: { lt: newCreated } } },
      select: { id: true, isPresent: true, lesson: { select: { created_at: true } } },
    });
    const present = before.filter((a) => a.isPresent);
    if (present.length) {
      const dates = present.map((a) => tashkentDateKey(a.lesson.created_at).split("-").reverse().join(".")).join(", ");
      throw new BadRequestException(`Talaba ${dates} kuni darsga kelgan. Qo'shilgan sana bundan keyin bo'lishi mumkin emas`);
    }

    await this.prisma.$raw().$transaction(async (tx) => {
      if (before.length) {
        await tx.attendance.deleteMany({ where: { id: { in: before.map((a) => a.id) } } });
      }
      const updated = await tx.studentGroup.update({
        where: { id: member.id },
        data: { created_at: newCreated, update_at: new Date() },
      });
      // A'zolik oyi o'zgardi — sababli darslar pulini qayta hisoblaymiz
      await this.finance.refreshStudentCredits(tx, studentId, groupId);
      await tx.auditLog.create({
        data: {
          branch_id: currentBranchId(), actor_id: actor.id, actor_role: actor.role,
          action: "student_group.joined_at", entity: "StudentGroup", entity_id: member.id,
          before: { created_at: member.created_at, removed_absences: before.length },
          after: { created_at: updated.created_at },
        },
      });
    });
    await this.bonus.recomputeSafe([studentId], groupId);
    return {
      success: true,
      message: before.length
        ? `Qo'shilgan sana o'zgartirildi. Undan oldingi ${before.length} ta "kelmadi" belgisi o'chirildi`
        : "Qo'shilgan sana o'zgartirildi",
    };
  }

  /** Guruh arxivi: chiqarilgan talabalar */
  async getArchive(groupId: number) {
    const group = await this.prisma.group.findFirst({ where: { id: groupId }, select: { id: true } });
    if (!group) throw new NotFoundException("Bunday guruh topilmadi.");
    const rows = await this.prisma.studentGroup.findMany({
      where: { group_id: groupId, status: Status.inactive },
      select: {
        created_at: true, left_at: true, left_reason: true,
        students: { select: { id: true, full_name: true, phone: true } },
      },
      orderBy: { left_at: "desc" },
    });
    return {
      success: true,
      data: rows.map((r) => ({
        student: r.students, joined_at: r.created_at, left_at: r.left_at, left_reason: r.left_reason,
      })),
    };
  }

  /** Talabani guruhdan arxivga o'tkazish (o'chirilmaydi) */
  async archiveStudent(groupId: number, studentId: number, reason: string | undefined, actor: { id: number; role: string }) {
    const member = await this.prisma.studentGroup.findFirst({
      where: { group_id: groupId, student_id: studentId, status: Status.active },
    });
    if (!member) throw new NotFoundException("Talaba bu guruhda faol emas");

    const now = new Date();
    await this.prisma.$raw().$transaction(async (tx) => {
      const updated = await tx.studentGroup.update({
        where: { id: member.id },
        data: { status: Status.inactive, left_at: now, left_reason: reason?.trim() || null, update_at: now },
      });
      await tx.auditLog.create({
        data: {
          branch_id: currentBranchId(), actor_id: actor.id, actor_role: actor.role,
          action: "student_group.archive", entity: "StudentGroup", entity_id: member.id,
          before: JSON.parse(JSON.stringify(member)), after: JSON.parse(JSON.stringify(updated)),
        },
      });
    });
    return { success: true, message: "Talaba arxivga o'tkazildi" };
  }

  /** Boshqa guruhga o'tkazish rejasi (nima bo'lishini ko'rsatadi, o'zgartirmaydi) */
  async transferPreview(groupId: number, studentId: number, toGroupId: number) {
    return this.finance.transferPreview(studentId, groupId, toGroupId).then((r) => ({
      ...r,
      data: Object.fromEntries(Object.entries(r.data).filter(([k]) => !k.startsWith("_"))),
    }));
  }

  /** Talabani boshqa guruhga o'tkazish (yangi guruhda jadval va joy tekshiriladi) */
  async transferStudent(
    groupId: number, studentId: number, toGroupId: number,
    actor: { id: number; role: string }, force = false,
  ) {
    const active = await this.prisma.studentGroup.findMany({
      where: { group_id: toGroupId, status: Status.active },
      select: { student_id: true },
    });
    if (active.some((a) => a.student_id === studentId)) {
      throw new ConflictException("Talaba yangi guruhda allaqachon bor");
    }
    await this.checkGroupChange(toGroupId, { students: [...active.map((a) => a.student_id), studentId], force } as UpdateGroupDto);
    return this.finance.transferStudent(studentId, groupId, toGroupId, actor);
  }

  /** Arxivdagi talabani guruhga qaytarish (jadval va joy tekshiriladi) */
  async restoreStudent(groupId: number, studentId: number, actor: { id: number; role: string }, force = false) {
    const member = await this.prisma.studentGroup.findFirst({
      where: { group_id: groupId, student_id: studentId, status: Status.inactive },
    });
    if (!member) throw new NotFoundException("Arxivda bunday talaba yo'q");

    const active = await this.prisma.studentGroup.findMany({
      where: { group_id: groupId, status: Status.active },
      select: { student_id: true },
    });
    await this.checkGroupChange(groupId, { students: [...active.map((a) => a.student_id), studentId], force } as UpdateGroupDto);

    // Keyingi oyda yoki undan keyin qaytsa, hisob qaytgan sanadan boshlanadi (oradagi oylar uchun qarz yozilmaydi)
    const now = new Date();
    const monthOf = (d: Date) => tashkentDateKey(d).slice(0, 7);
    const rejoined = member.left_at && monthOf(member.left_at) < monthOf(now);

    await this.prisma.$raw().$transaction(async (tx) => {
      const updated = await tx.studentGroup.update({
        where: { id: member.id },
        data: {
          status: Status.active, left_at: null, left_reason: null, update_at: now,
          ...(rejoined ? { created_at: now } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          branch_id: currentBranchId(), actor_id: actor.id, actor_role: actor.role,
          action: "student_group.restore", entity: "StudentGroup", entity_id: member.id,
          before: JSON.parse(JSON.stringify(member)), after: JSON.parse(JSON.stringify(updated)),
        },
      });
    });
    return { success: true, message: "Talaba guruhga qaytarildi" };
  }

  async toggleStatus(id: number, status: GroupStatus, force?: boolean) {
    await this.checkGroupChange(id, { status, force });

    return this.prisma.group.update({
      where: { id },
      data: { status },
    });
  }

  async deleteGroup(id: number) {
    const group = await this.prisma.group.findFirst({ where: { id } });
    if (!group) throw new NotFoundException(`Guruh topilmadi (id: ${id})`);

    if (await this.prisma.studentCharge.count({ where: { group_id: id } })) {
      throw new ConflictException("Guruhda to'lov hisoblari bor, o'chirib bo'lmaydi. Holatini o'zgartiring.");
    }

    await this.prisma.groupTeacher.deleteMany({ where: { group_id: id } });
    await this.prisma.studentGroup.deleteMany({ where: { group_id: id } });

    await this.prisma.group.delete({ where: { id } });
    return { message: "Guruh muvaffaqiyatli o'chirildi" };
  }

  async getSchedules(groupId: number, userId: number, role: Role) {
    const group = await this.prisma.group.findFirst({
      where: { id: groupId },
      include: { courses: true, groupTeachers: true },
    });

    if (!group) {
      throw new NotFoundException("Group not found");
    }

    // Teacher faqat o'z groupini ko'ra oladi
    const teacherId = group.groupTeachers?.find((gt) => gt.teacher_id === userId)?.teacher_id;

    if (role === Role.TEACHER && !teacherId) {
      throw new ForbiddenException("You don't have access to this group");
    }

    const weekDayMap = {
      SUNDAY: 0,
      MONDAY: 1,
      TUESDAY: 2,
      WEDNESDAY: 3,
      THURSDAY: 4,
      FRIDAY: 5,
      SATURDAY: 6,
    };

    const monthNames = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];

    const { start_date, week_day, courses } = group;
    const duration = courses.duration_month;
    const targetWeekDays = week_day.map((wd) => weekDayMap[wd]);

    const completedLessons = await this.prisma.lesson.findMany({
      where: {
        group_id: groupId,
      },
      select: { created_at: true },
    });

    const completedDates = new Set(
      completedLessons.map((l) => tashkentDateKey(l.created_at)),
    );

    const schedules = {};
    const now = new Date();
    let currentDate = new Date(start_date);

    for (let i = 1; i <= duration; i++) {
      const monthDates = [] as {
        day: number;
        month: string;
        isCompleted: boolean;
      }[];
      const monthStart = new Date(currentDate);
      const endOfPeriod = new Date(currentDate);
      endOfPeriod.setMonth(endOfPeriod.getMonth() + 1);

      const isActive = now >= monthStart && now < endOfPeriod;

      while (currentDate < endOfPeriod) {
        if (targetWeekDays.includes(currentDate.getDay())) {
          const dateStr = tashkentDateKey(currentDate);
          monthDates.push({
            day: currentDate.getDate(),
            month: monthNames[currentDate.getMonth()],
            isCompleted: completedDates.has(dateStr),
          });
        }
        currentDate.setDate(currentDate.getDate() + 1);
      }
      schedules[i] = {
        isActive,
        day: monthDates,
      };
    }
    return [schedules];
  }

  async createLesson(
    groupId: number,
    payload: CreateLessonDto,
    dateStr: string,
    currentUser: { id: number; role: Role },
  ) {
    const { dateKey, startOfDay } = this.getDayRange(dateStr);
    if (dateKey > tashkentDateKey(new Date())) {
      throw new BadRequestException("Kelajakdagi sanaga yo'qlama qilib bo'lmaydi");
    }

    const group = await this.prisma.group.findFirst({
      where: { id: groupId, status: Status.active },
      include: {
        courses: { select: { duration_hours: true, billing_type: true, allow_extra_lessons: true } },
        groupTeachers: { select: { teacher_id: true } },
      },
    });
    if (!group) {
      throw new NotFoundException("Bunday guruh topilmadi yoki nofaol.");
    }

    // Jadvaldan tashqari kun (qo'shimcha dars): paket kurslarda yoki qo'shimcha darsga ruxsat bor
    // oylik kurslarda (bepul dars). Izoh majburiy
    const WEEK = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
    const weekDay = WEEK[new Date(`${dateKey}T00:00:00.000Z`).getUTCDay()];
    const startKey = tashkentDateKey(group.start_date);
    const extraDay = !group.week_day.includes(weekDay);
    if (dateKey < startKey) {
      throw new BadRequestException("Guruh boshlanishidan oldingi sanaga dars qo'shib bo'lmaydi");
    }
    // Oylik kursdagi qo'shimcha dars: bepul, to'lov va ustoz haqiga kirmaydi.
    // Paket kursda: ustoz yoki admin tanlaydi (bepul — paketdan ayrilmaydi, ustozga haq yozilmaydi)
    const isPackage = group.courses.billing_type === "PACKAGE";
    const freeExtra = extraDay && !isPackage;
    if (extraDay) {
      if (freeExtra && !group.courses.allow_extra_lessons) {
        throw new BadRequestException(
          "Oylik kursda dars faqat jadvaldagi kunlarda bo'ladi. Qo'shimcha darslar uchun kurs sozlamasida ruxsat bering",
        );
      }
      if ((payload.note ?? "").trim().length < 3) {
        throw new BadRequestException(
          "Jadvaldan tashqari dars kuni: izoh majburiy (nega shu kuni dars bo'lganini yozing)",
        );
      }
    }

    // Teacher: faqat o'z guruhi, faqat bugun. Jadvaldagi kunda — dars vaqti ichida;
    // paket kursda jadvaldan tashqari bugungi kunda — istalgan vaqtda (izoh bilan).
    // ADMIN / SUPERADMIN: o'tgan kunlarni ham tahrirlay oladi.
    const isTeacher = currentUser.role === Role.TEACHER;
    if (isTeacher) {
      if (!group.groupTeachers.some((gt) => gt.teacher_id === currentUser.id)) {
        throw new ForbiddenException("Bu sizning guruhingiz emas");
      }
      if (dateKey !== tashkentDateKey(new Date())) {
        throw new ForbiddenException("Ustoz faqat bugungi kun yo'qlamasini qila oladi");
      }
      if (!extraDay) assertWithinLessonTime(group, startOfDay);
    }

    const attendances = payload.attendances ?? [];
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

    const author = {
      teacher_id: isTeacher ? currentUser.id : null,
      user_id: isTeacher ? null : currentUser.id,
    };
    const lessonData = {
      topic: payload.topic,
      description: payload.description,
      // Izoh faqat jadvaldan tashqari kunda saqlanadi
      note: extraDay ? payload.note!.trim() : null,
      // Paket kursda tanlov berilmasa — mavjud holat saqlanadi (yangi dars: to'lovli)
      ...(isPackage
        ? (extraDay && payload.extra_free !== undefined ? { is_extra: !!payload.extra_free } : {})
        : { is_extra: freeExtra }),
    };

    // Guruh va talabalar yuqorida tekshirilgan
    // Bir kunga bitta dars: bazadagi UNIQUE(group_id, lesson_date) kafolatlaydi.
    // Bir vaqtda ikki so'rov kelsa, ikkinchisi P2002 oladi va qayta urinishda mavjud darsni yangilaydi.
    const lessonDate = lessonDateValue(dateKey);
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
        // Paket kurs: qo'shimcha dars bepul/to'lovli tanlovi kim tomonidan qilingani (audit)
        if (isPackage && extraDay && (!existing || existing.is_extra !== lesson.is_extra)) {
          await tx.auditLog.create({
            data: {
              branch_id: group.branch_id, actor_id: currentUser.id, actor_role: currentUser.role,
              action: "lesson.extra_mode", entity: "Lesson", entity_id: lesson.id,
              before: existing ? { free: existing.is_extra } : undefined,
              after: { free: lesson.is_extra, date: dateKey },
            },
          });
        }

        // Faqat yuborilgan o'quvchilarning yozuvi yangilanadi (o'chirilmaydi):
        // probniy (P) va sababli (S) belgilari saqlanib qoladi.
        // Kelgan bo'lsa "sababli" olinadi, kelmagan bo'lsa "probniy" va kech daqiqa olinadi.
        for (const a of attendances) {
          const late = a.isPresent && a.late_minutes ? a.late_minutes : null;
          await tx.attendance.upsert({
            where: { lesson_id_student_id: { lesson_id: lesson.id, student_id: a.student_id } },
            update: {
              ...author,
              isPresent: a.isPresent,
              late_minutes: late,
              ...(a.isPresent ? { excused: false } : { is_trial: false }),
            },
            create: {
              ...author,
              lesson_id: lesson.id,
              student_id: a.student_id,
              isPresent: a.isPresent,
              late_minutes: late,
              created_at: startOfDay,
            },
          });
        }
        // Sababli belgisi o'zgargan bo'lishi mumkin — keyingi oy to'lovidagi ayirmani yangilaymiz
        await this.finance.refreshCreditsAfterLesson(
          tx, groupId, attendances.map((a) => a.student_id), dateKey,
        );
        return !existing;
      }),
    );

    // Bonus so'm: darsga kelish va ketma-ketlik qayta hisoblanadi
    await this.bonus.recomputeSafe(attendances.map((a) => a.student_id), groupId);

    const telegram = await this.sendLessonToTelegram(groupId, dateKey);
    const result = await this.getLessonByDate(groupId, dateKey);
    return {
      ...result,
      telegram,
      message: isNew ? "Dars muvaffaqiyatli yaratildi" : "Dars yangilandi",
    };
  }

  /**
   * Paket kurs: jadvaldan tashqari (qo'shimcha) darsni bepul yoki to'lovli qilish.
   * Bepul — paketdan ayrilmaydi va ustozga haq yozilmaydi. Ustoz (o'z guruhi) va admin.
   */
  async setExtraFree(groupId: number, lessonId: number, free: boolean, currentUser: { id: number; role: string }) {
    const group = await this.prisma.group.findFirst({
      where: { id: groupId },
      select: {
        id: true, branch_id: true, week_day: true,
        courses: { select: { billing_type: true } },
        groupTeachers: { where: { status: Status.active }, select: { teacher_id: true } },
      },
    });
    if (!group) throw new NotFoundException("Guruh topilmadi");
    if (group.courses.billing_type !== "PACKAGE") {
      throw new BadRequestException("Bu faqat paket kurslar uchun (oylik kursda qo'shimcha dars doim bepul)");
    }
    if (currentUser.role === Role.TEACHER && !group.groupTeachers.some((t) => t.teacher_id === currentUser.id)) {
      throw new ForbiddenException("Bu sizning guruhingiz emas");
    }
    const lesson = await this.prisma.lesson.findFirst({
      where: { id: lessonId, group_id: groupId },
      select: { id: true, is_extra: true, lesson_date: true, created_at: true },
    });
    if (!lesson) throw new NotFoundException("Dars topilmadi");
    const dateKey = tashkentDateKey(lesson.created_at);
    const WEEK = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
    const weekDay = WEEK[new Date(`${dateKey}T00:00:00.000Z`).getUTCDay()];
    if (group.week_day.includes(weekDay as any)) {
      throw new BadRequestException("Jadvaldagi dars kunini bepul qilib bo'lmaydi");
    }
    if (lesson.is_extra === free) return { success: true, message: "O'zgarish yo'q" };

    await this.prisma.$raw().$transaction(async (tx) => {
      await tx.lesson.update({ where: { id: lesson.id }, data: { is_extra: free } });
      await tx.auditLog.create({
        data: {
          branch_id: group.branch_id, actor_id: currentUser.id, actor_role: currentUser.role,
          action: "lesson.extra_mode", entity: "Lesson", entity_id: lesson.id,
          before: { free: lesson.is_extra }, after: { free, date: dateKey },
        },
      });
    });

    // Bonus va Telegram xabari yangilanadi
    const att = await this.prisma.attendance.findMany({ where: { lesson_id: lesson.id }, select: { student_id: true } });
    await this.bonus.recomputeSafe(att.map((a) => a.student_id), groupId);
    await this.sendLessonToTelegram(groupId, dateKey).catch(() => null);
    return { success: true, message: free ? "Dars bepul qilindi (paketdan ayrilmaydi)" : "Dars to'lovli qilindi" };
  }

  /**
   * Yo'qlamani guruhning Telegram chatiga yuboradi.
   * Birinchi saqlashda yangi xabar, keyingilarida o'sha xabar tahrirlanadi.
   * Xato bo'lsa yo'qlama baribir saqlangan bo'ladi, faqat holat qaytadi.
   */
  private async sendLessonToTelegram(
    groupId: number,
    dateKey: string,
  ): Promise<{ status: "off" | "sent" | "edited" | "failed"; error?: string }> {
    const group = await this.prisma.group.findFirst({
      where: { id: groupId },
      select: { name: true, start_time: true, day_times: true, tg_chat_id: true, week_day: true },
    });
    if (!group?.tg_chat_id || !this.telegram.enabled) return { status: "off" };

    const lesson = await this.prisma.lesson.findFirst({
      where: { group_id: groupId, lesson_date: lessonDateValue(dateKey) },
      select: {
        id: true, topic: true, tg_message_id: true, note: true, is_extra: true,
        attendances: {
          select: {
            isPresent: true, excused: true, is_trial: true, late_minutes: true,
            students: { select: { full_name: true } },
          },
        },
      },
    });
    if (!lesson) return { status: "off" };

    const [y, m, d] = dateKey.split("-");
    const weekDay = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"][
      new Date(`${dateKey}T12:00:00Z`).getUTCDay()
    ];
    const dayUz: Record<string, string> = {
      MONDAY: "Dush", TUESDAY: "Sesh", WEDNESDAY: "Chor", THURSDAY: "Pay",
      FRIDAY: "Jum", SATURDAY: "Shan", SUNDAY: "Yak",
    };
    const byName = (a: { students: { full_name: string } }, b: { students: { full_name: string } }) =>
      a.students.full_name.localeCompare(b.students.full_name);
    const came = lesson.attendances.filter((a) => a.isPresent).sort(byName);
    const absent = lesson.attendances.filter((a) => !a.isPresent).sort(byName);

    // Har bir talaba alohida qatorda, raqam bilan
    const cameLines = came.map((a, i) => {
      const notes: string[] = [];
      if (a.late_minutes) notes.push(`${a.late_minutes} daq. kech`);
      if (a.is_trial) notes.push("probniy");
      return `${i + 1}. ${tgEscape(a.students.full_name)}${notes.length ? ` — ${notes.join(", ")}` : ""}`;
    });
    const absentLines = absent.map(
      (a, i) => `${i + 1}. ${tgEscape(a.students.full_name)}${a.excused ? " — sababli" : ""}`,
    );

    // Qo'shimcha dars (jadvalda yo'q kun) — saytdagi "qo'shimcha" belgisi bilan bir xil:
    // oylik kursda "(bepul)", paket kursda shunchaki "Qo'shimcha dars". Izoh ko'rsatiladi,
    // odatiy dars vaqti bu kunga to'g'ri kelmasligi mumkin — vaqt yozilmaydi
    const extra = !group.week_day.includes(weekDay);
    const lines = [
      `📚 <b>${tgEscape(group.name)}</b> — ${d}.${m}.${y}, ${dayUz[weekDay]}${extra ? "" : ` ${timeForDay(group, weekDay)}`}`,
      ...(extra ? [lesson.is_extra ? "➕ <b>Qo'shimcha dars (bepul)</b>" : "➕ <b>Qo'shimcha dars</b>"] : []),
      ...(extra && lesson.note ? [`💬 Izoh: ${tgEscape(lesson.note)}`] : []),
      ...(lesson.topic ? [`📝 Mavzu: ${tgEscape(lesson.topic)}`] : []),
      "",
      `✅ <b>Keldi (${came.length}):</b>`,
      ...(cameLines.length ? cameLines : ["—"]),
      "",
      `❌ <b>Kelmadi (${absent.length}):</b>`,
      ...(absentLines.length ? absentLines : ["—"]),
    ];
    const html = lines.join("\n");

    try {
      if (lesson.tg_message_id) {
        try {
          await this.telegram.editMessage(group.tg_chat_id, lesson.tg_message_id, html);
          return { status: "edited" };
        } catch (e) {
          // Eski xabar o'chirilgan bo'lsa yangisi yuboriladi
          this.telegram.log(e, `edit lesson ${lesson.id}`);
        }
      }
      const messageId = await this.telegram.sendMessage(group.tg_chat_id, html);
      await this.prisma.lesson.update({ where: { id: lesson.id }, data: { tg_message_id: messageId } });
      return { status: "sent" };
    } catch (e: any) {
      this.telegram.log(e, `send lesson ${lesson.id}`);
      return { status: "failed", error: e?.message ?? "Telegram xatosi" };
    }
  }

  /** Bot qo'shilgan Telegram guruh chatlari (tanlash uchun) va hozirgi ulangan chat */
  async getTelegramChats(groupId: number) {
    const group = await this.prisma.group.findFirst({
      where: { id: groupId },
      select: { tg_chat_id: true, tg_chat_title: true },
    });
    if (!group) throw new NotFoundException("Bunday guruh topilmadi.");
    if (!this.telegram.enabled) {
      return { success: true, data: { enabled: false, current: group, chats: [] } };
    }
    try {
      const [chats, bot_username] = await Promise.all([this.telegram.recentChats(), this.telegram.botUsername()]);
      return { success: true, data: { enabled: true, current: group, chats, bot_username } };
    } catch (e: any) {
      throw new BadRequestException(`Telegramdan chatlarni olib bo'lmadi: ${e?.message ?? e}`);
    }
  }

  /** Guruhga Telegram chatini ulash yoki uzish (chat_id = null) */
  async setTelegramChat(groupId: number, chatId: string | null, chatTitle?: string | null) {
    const group = await this.prisma.group.findFirst({ where: { id: groupId }, select: { id: true } });
    if (!group) throw new NotFoundException("Bunday guruh topilmadi.");
    await this.prisma.group.update({
      where: { id: groupId },
      data: { tg_chat_id: chatId || null, tg_chat_title: chatId ? chatTitle || chatId : null },
    });
    return { success: true, message: chatId ? "Telegram chat ulandi" : "Telegram chat uzildi" };
  }

  // Sana har doim Asia/Tashkent bo'yicha (server vaqt zonasiga bog'liq emas)
  private getDayRange(dateStr?: string) {
    const dateKey = dateStr || tashkentDateKey(new Date());
    const startOfDay = new Date(`${dateKey}T00:00:00.000+05:00`);
    const endOfDay = new Date(`${dateKey}T23:59:59.999+05:00`);

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ||
      isNaN(startOfDay.getTime()) ||
      tashkentDateKey(startOfDay) !== dateKey
    ) {
      throw new BadRequestException("Noto'g'ri sana (YYYY-MM-DD kutilgan)");
    }
    return { dateKey, startOfDay, endOfDay };
  }

  async getLessonByDate(
    groupId: number,
    dateStr?: string,
    currentUser?: { id: number; role: Role },
  ) {
    const { dateKey } = this.getDayRange(dateStr);

    const group = await this.prisma.group.findFirst({
      where: { id: groupId },
      select: { id: true, groupTeachers: { select: { teacher_id: true } } },
    });
    if (!group) throw new NotFoundException("Bunday guruh topilmadi.");

    // Teacher faqat o'z guruhini ko'ra oladi
    if (
      currentUser?.role === Role.TEACHER &&
      !group.groupTeachers.some((gt) => gt.teacher_id === currentUser.id)
    ) {
      throw new ForbiddenException("Bu sizning guruhingiz emas");
    }

    const lesson = await this.prisma.lesson.findFirst({
      where: { group_id: groupId, lesson_date: lessonDateValue(dateKey) },
    });

    if (!lesson) {
      throw new NotFoundException("Bu sanada dars topilmadi.");
    }

    const attendances = await this.prisma.attendance.findMany({
      where: { lesson_id: lesson.id },
      orderBy: { id: "asc" },
    });

    const groupStudents = await this.prisma.studentGroup.findMany({
      where: {
        group_id: groupId,
        status: Status.active,
      },
      select: {
        students: {
          select: {
            id: true,
            full_name: true,
            photo: true,
          },
        },
      },
    });
    const students = groupStudents.map((el) => el.students);
    const attMap = new Map(attendances.map((a) => [a.student_id, a]));

    const attendanceList = students.map((student) => ({
      student_id: student.id,
      full_name: student.full_name,
      photo: student.photo,
      isPresent: !!attMap.get(student.id)?.isPresent,
      late_minutes: attMap.get(student.id)?.late_minutes ?? null,
    }));

    return {
      success: true,
      data: {
        lesson: {
          id: lesson.id,
          topic: lesson.topic,
          description: lesson.description,
          note: lesson.note,
          is_extra: lesson.is_extra,
          created_at: lesson.created_at,
        },
        attendance: attendanceList,
      },
    };
  }

  /** Dashboard: tanlangan kundagi barcha darslar (vaqt bo'yicha) va holati */
  async getDaySchedule(dateStr?: string) {
    const now = tashkentNow();
    const dateKey = dateStr || now.dateKey;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new BadRequestException("Sana noto'g'ri (YYYY-MM-DD kutilgan)");
    }
    const weekDay = new Date(`${dateKey}T12:00:00.000Z`)
      .toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })
      .toUpperCase();
    const dayEnd = new Date(`${dateKey}T23:59:59.999+05:00`);
    const lessonDate = lessonDateValue(dateKey);

    const groups = await this.prisma.group.findMany({
      where: { status: GroupStatus.active, start_date: { lte: dayEnd } },
      select: {
        id: true, name: true, week_day: true, start_time: true, day_times: true,
        courses: { select: { name: true, duration_hours: true } },
        rooms: { select: { name: true } },
        groupTeachers: {
          where: { status: "active" },
          select: { teacher: { select: { full_name: true } } },
        },
        _count: { select: { studentGroups: { where: { status: Status.active } } } },
        lessons: {
          where: { lesson_date: lessonDate },
          select: { note: true, _count: { select: { attendances: true } } },
        },
        lessonCancels: { where: { date: lessonDate }, select: { reason: true } },
      },
    });

    const toMin = (t: string) => {
      const [h, m] = t.split(":").map(Number);
      return h * 60 + m;
    };
    const fmt = (m: number) =>
      `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const items: any[] = [];
    for (const g of groups) {
      const scheduled = g.week_day.includes(weekDay);
      const held = g.lessons.some((l) => l._count.attendances > 0);
      // Jadvaldan tashqari kun: faqat yo'qlama qilingan qo'shimcha dars ko'rsatiladi
      if (!scheduled && !held) continue;

      const start = toMin(timeForDay(g, weekDay));
      // Diqqat: Course.duration_hours ustunida DAQIQA saqlanadi
      const end = start + Number(g.courses.duration_hours || 0);
      const cancel = g.lessonCancels[0];

      let status: "upcoming" | "ongoing" | "done" | "missed" | "cancelled";
      if (held) status = "done";
      else if (cancel) status = "cancelled";
      else if (dateKey > now.dateKey) status = "upcoming";
      else if (dateKey < now.dateKey) status = "missed";
      else if (now.minutes < start) status = "upcoming";
      else if (now.minutes <= end) status = "ongoing";
      else status = "missed";

      items.push({
        group_id: g.id,
        group: g.name,
        course: g.courses.name,
        room: g.rooms?.name || null,
        teachers: g.groupTeachers.map((t) => t.teacher.full_name),
        students: g._count.studentGroups,
        start: fmt(start),
        end: fmt(end),
        extra: !scheduled,
        note: !scheduled ? g.lessons[0]?.note || null : null,
        status,
        reason: status === "cancelled" ? cancel.reason : null,
      });
    }

    items.sort((a, b) => a.start.localeCompare(b.start) || a.group.localeCompare(b.group));
    return { success: true, date: dateKey, today: now.dateKey, weekDay, data: items };
  }

  async getJournal(
    groupId: number,
    month: string | undefined,
    userId: number,
    role: Role,
  ) {
    const todayKey = tashkentDateKey(new Date());
    const monthKey = month || todayKey.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
      throw new BadRequestException("month noto'g'ri (YYYY-MM kutilgan)");
    }

    const group = await this.prisma.group.findFirst({
      where: { id: groupId },
      select: {
        id: true,
        start_date: true,
        week_day: true,
        courses: { select: { billing_type: true } },
        groupTeachers: { select: { teacher_id: true } },
      },
    });
    if (!group) throw new NotFoundException("Bunday guruh topilmadi.");

    if (
      role === Role.TEACHER &&
      !group.groupTeachers.some((gt) => gt.teacher_id === userId)
    ) {
      throw new ForbiddenException("Bu sizning guruhingiz emas");
    }

    const [lessons, studentGroups] = await Promise.all([
      this.prisma.lesson.findMany({
        // Faqat yo'qlamasi bor darslar "o'tilgan" hisoblanadi
        where: { group_id: groupId, attendances: { some: {} } },
        select: { id: true, topic: true, note: true, is_extra: true, created_at: true },
        orderBy: { id: "asc" },
      }),
      // Arxivdagilar ham olinadi: faqat shu oyda belgisi bo'lsa ko'rsatiladi (pastda)
      this.prisma.studentGroup.findMany({
        where: { group_id: groupId, status: { in: [Status.active, Status.inactive] } },
        select: {
          status: true, created_at: true, billing_from: true,
          students: { select: { id: true, full_name: true } },
        },
      }),
    ]);

    // Qo'shilgan sana va qaysi guruhdan o'tkazilgani (jurnalda ko'rsatiladi)
    const joinInfo = new Map(
      (await this.withJoinInfo(studentGroups)).map((s) => [s.id, s]),
    );
    const archivedIds = new Set(
      studentGroups.filter((sg) => sg.status === Status.inactive).map((sg) => sg.students.id),
    );
    const students = studentGroups
      .map((sg) => sg.students)
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    // Dars sanasi = Lesson.created_at ning Asia/Tashkent bo'yicha kuni
    const lessonDate = new Map<number, string>();
    const lessonByDate = new Map<string, { id: number; topic: string; note: string | null }>();
    // Oylik kursdagi qo'shimcha (bepul) dars kunlari: asosiy davomat foiziga kirmaydi
    const freeDates = new Set<string>();
    for (const l of lessons) {
      const key = tashkentDateKey(l.created_at);
      lessonDate.set(l.id, key);
      lessonByDate.set(key, { id: l.id, topic: l.topic, note: l.note }); // bir kunda bir nechta bo'lsa, oxirgisi
      if (l.is_extra) freeDates.add(key);
      else freeDates.delete(key);
    }

    // Yo'qlama: talaba -> { sana: keldi/kelmadi }. Bir xil sana uchun oxirgi yozuv (katta id) hisobga olinadi
    const records = new Map<number, Record<string, boolean>>();
    const excusedRec = new Map<number, Record<string, boolean>>();
    const trialRec = new Map<number, Record<string, boolean>>();
    const lateRec = new Map<number, Record<string, number>>();
    for (const s of students) {
      records.set(s.id, {});
      excusedRec.set(s.id, {});
      trialRec.set(s.id, {});
      lateRec.set(s.id, {});
    }

    const lessonIds = lessons.map((l) => l.id);
    const studentIds = students.map((s) => s.id);
    if (lessonIds.length && studentIds.length) {
      const attendances = await this.prisma.attendance.findMany({
        where: {
          lesson_id: { in: lessonIds },
          student_id: { in: studentIds },
        },
        select: { lesson_id: true, student_id: true, isPresent: true, excused: true, is_trial: true, late_minutes: true },
        orderBy: { id: "asc" },
      });
      for (const a of attendances) {
        const date = lessonDate.get(a.lesson_id);
        if (!date) continue;
        records.get(a.student_id)![date] = a.isPresent;
        if (!a.isPresent && a.excused) excusedRec.get(a.student_id)![date] = true;
        else delete excusedRec.get(a.student_id)![date];
        if (a.isPresent && a.is_trial) trialRec.get(a.student_id)![date] = true;
        else delete trialRec.get(a.student_id)![date];
        // Kech kelgan bo'lsa necha daqiqa (faqat kelganda)
        if (a.isPresent && a.late_minutes) lateRec.get(a.student_id)![date] = a.late_minutes;
        else delete lateRec.get(a.student_id)![date];
      }
    }

    // Asosiy admin bekor qilgan kunlar (bayram va h.k.)
    const cancelRows = await this.prisma.lessonCancel.findMany({
      where: {
        group_id: groupId,
        date: {
          gte: new Date(`${monthKey}-01T00:00:00.000Z`),
          lt: new Date(Date.UTC(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 1)),
        },
      },
      select: { id: true, date: true, reason: true },
    });
    // Kelmagan talabalarga yozilgan izohlar (eng eskisi birinchi)
    const commentRows = await this.prisma.attendanceComment.findMany({
      where: {
        group_id: groupId,
        date: {
          gte: new Date(`${monthKey}-01T00:00:00.000Z`),
          lt: new Date(Date.UTC(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 1)),
        },
      },
      orderBy: { id: "asc" },
      select: { id: true, student_id: true, date: true, author_name: true, author_role: true, text: true, created_at: true },
    });
    type JournalComment = { id: number; author_name: string; author_role: string; text: string; created_at: Date };
    const commentsRec = new Map<number, Record<string, JournalComment[]>>();
    for (const c of commentRows) {
      const date = c.date.toISOString().slice(0, 10);
      if (!commentsRec.has(c.student_id)) commentsRec.set(c.student_id, {});
      const rec = commentsRec.get(c.student_id)!;
      (rec[date] ??= []).push({
        id: c.id, author_name: c.author_name, author_role: c.author_role, text: c.text, created_at: c.created_at,
      });
    }

    const cancelByDate = new Map<string, { id: number; reason: string }>();
    for (const c of cancelRows) {
      cancelByDate.set(c.date.toISOString().slice(0, 10), { id: c.id, reason: c.reason });
    }

    // Kunlar: guruhning dars kunlari (start_date dan boshlab) + dars o'tilgan boshqa kunlar
    const WEEK_DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
    const [y, m] = monthKey.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startKey = tashkentDateKey(group.start_date);
    const scheduled = new Set<string>(group.week_day);

    const days: {
      date: string;
      status: "held" | "today" | "missed" | "upcoming" | "cancelled";
      topic?: string;
      cancel_id?: number;
      reason?: string;
      /** Jadvaldan tashqari (qo'shimcha) dars kuni va uning izohi */
      extra?: boolean;
      note?: string | null;
      /** Oylik kursdagi bepul qo'shimcha dars (to'lov va ustoz haqiga kirmaydi) */
      free?: boolean;
    }[] = [];

    // Paket kurs: qo'shimcha dars tanlovini (bepul/to'lovli) oxirgi marta ustoz qilganmi
    const teacherSet = new Set<number>();
    if (group.courses?.billing_type === "PACKAGE") {
      const ids = lessons.map((l) => l.id);
      const logs = ids.length
        ? await this.prisma.$raw().auditLog.findMany({
            where: { action: "lesson.extra_mode", entity: "Lesson", entity_id: { in: ids } },
            orderBy: { id: "asc" },
            select: { entity_id: true, actor_role: true },
          })
        : [];
      const last = new Map<number, string>();
      for (const lg of logs) last.set(lg.entity_id!, lg.actor_role);
      for (const [id, roleName] of last) if (roleName === Role.TEACHER) teacherSet.add(id);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${monthKey}-${String(d).padStart(2, "0")}`;
      const weekDay = WEEK_DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
      const lesson = lessonByDate.get(date);
      const isScheduled = scheduled.has(weekDay) && date >= startKey;
      const cancel = cancelByDate.get(date);
      if (!isScheduled && !lesson && !cancel) continue;

      if (cancel && !lesson) {
        days.push({ date, status: "cancelled", cancel_id: cancel.id, reason: cancel.reason });
      } else if (lesson) {
        days.push({
          date, status: "held", topic: lesson.topic,
          ...(isScheduled
            ? {}
            : { extra: true, note: lesson.note, lesson_id: lesson.id, extra_by_teacher: teacherSet.has(lesson.id) }),
          ...(freeDates.has(date) ? { free: true } : {}),
        });
      }
      else if (date === todayKey) days.push({ date, status: "today" });
      else if (date < todayKey) days.push({ date, status: "missed" });
      else days.push({ date, status: "upcoming" });
    }

    // onlyFree: false — asosiy darslar, true — faqat qo'shimcha (bepul) darslar
    const stat = (rec: Record<string, boolean>, prefix?: string, onlyFree = false) => {
      let present = 0;
      let total = 0;
      for (const [date, isPresent] of Object.entries(rec)) {
        if (prefix && !date.startsWith(prefix)) continue;
        if (freeDates.has(date) !== onlyFree) continue;
        total++;
        if (isPresent) present++;
      }
      return {
        present,
        total,
        percent: total ? Math.round((present / total) * 100) : 0,
      };
    };

    // Oy navigatsiyasi chegarasi: guruh boshlangan oydan, bugungi oygacha (yoki oxirgi dars oyigacha)
    const months = [
      startKey.slice(0, 7),
      ...Array.from(lessonDate.values()).map((k) => k.slice(0, 7)),
    ];
    const from = months.reduce((a, b) => (b < a ? b : a));
    const to = [todayKey.slice(0, 7), ...months].reduce((a, b) => (b > a ? b : a));

    // Arizalardan: shu guruhga probniyga yozilganlar (ustoz oldindan biladi)
    const trialLeads = await this.prisma.lead.findMany({
      where: { trial_group_id: groupId, status: "TRIAL", student_id: { not: null } },
      select: { student_id: true, trial_date: true },
    });
    const trialPlanned = new Map(
      trialLeads.map((l) => [l.student_id!, l.trial_date ? tashkentDateKey(l.trial_date) : null]),
    );

    return {
      success: true,
      data: {
        range: { from, to },
        days,
        students: students.map((s) => {
          const rec = records.get(s.id)!;
          const archived = archivedIds.has(s.id);
          const monthRecords: Record<string, boolean> = {};
          const monthExcused: Record<string, boolean> = {};
          const exc = excusedRec.get(s.id)!;
          const tri = trialRec.get(s.id)!;
          const monthTrial: Record<string, boolean> = {};
          const lat = lateRec.get(s.id)!;
          const monthLate: Record<string, number> = {};
          for (const day of days) {
            if (day.date in rec) monthRecords[day.date] = rec[day.date];
            if (exc[day.date]) monthExcused[day.date] = true;
            if (tri[day.date]) monthTrial[day.date] = true;
            if (lat[day.date]) monthLate[day.date] = lat[day.date];
          }
          return {
            id: s.id,
            full_name: s.full_name,
            archived,
            joined_at: joinInfo.get(s.id)?.joined_at ?? null,
            billing_from: joinInfo.get(s.id)?.billing_from ?? null,
            transferred_from: joinInfo.get(s.id)?.transferred_from ?? null,
            trial_planned: trialPlanned.has(s.id) ? (trialPlanned.get(s.id) ?? "") : null,
            records: monthRecords,
            excused: monthExcused,
            trial: monthTrial,
            late: monthLate,
            comments: commentsRec.get(s.id) ?? {},
            month: {
              ...stat(rec, monthKey),
              late: Object.keys(monthLate).length,
              extra: stat(rec, monthKey, true),
            },
            course: stat(rec),
          };
        })
          // Arxivdagi talaba: faqat shu oyda belgisi bo'lsa
          .filter((s) => !s.archived || Object.keys(s.records).length > 0),
      },
    };
  }
}