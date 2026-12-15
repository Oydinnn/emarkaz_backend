import { currentUserId } from "src/common/tenant/tenant.context";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { CreateTeacherDto } from "./dto/create.dto";
import * as bcrypt from "bcrypt";
import * as fs from "fs";
import { EmailService } from "src/common/email/email.service";
import { Status, TeacherGroupStatus } from "@prisma/client";
import { UpdateTeacherDto } from "./dto/update.dto";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { assertUsernameFree, normalizeUsername } from "src/common/utills/username";

@Injectable()
export class TeachersService {
  constructor(
    private prisma: PrismaService,
    private emailService: EmailService,
  ) {}

  /** Yuklangan rasmni xavfsiz o'chirish (xato bo'lsa e'tiborsiz) */
  private removeUpload(filename?: string) {
    if (!filename) return;
    const path = `src/uploads/${filename}`;
    try {
      if (fs.existsSync(path)) fs.unlinkSync(path);
    } catch {
      /* e'tiborsiz */
    }
  }

  async getAllTeachers() {
    const teachers = await this.prisma.teacher.findMany({
      where: {
        status: Status.active,
      },
      select: {
        id: true,
        username: true,
        full_name: true,
        phone: true,
        photo: true,
        birth_date: true,
        address: true,
        created_at: true,
        groupTeachers: {
          select: {
            group: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: {
        created_at: "desc",
      },
    });

    const formatedTeachers = teachers.map((el) => ({
      id: el.id,
      username: el.username,
      full_name: el.full_name,
      phone: el.phone,
      photo: el.photo ? `/files/${el.photo}` : "",
      birth_date: el.birth_date,
      address: el.address,
      created_at: el.created_at,
      groups: el.groupTeachers.map((gt) => gt.group),
    }));

    return {
      success: true,
      data: formatedTeachers,
    };
  }

  async getMyGroups(teacherId: number) {
    // 1. O'qituvchining guruhlarini olish
    const groups = await this.prisma.group.findMany({
      where: {
        groupTeachers: {
          some: {
            teacher_id: teacherId,
            status: TeacherGroupStatus.active, // Faqat active statusdagi guruhlar
          },
        },
      },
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
          },
        },
        rooms: {
          select: {
            id: true,
            name: true,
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
      course: el.courses?.name || "Noma'lum",
      course_duration_month: el.courses?.duration_month || 0,
      course_duration_hours: el.courses?.duration_hours || 0,
      room: el.rooms?.name || "Noma'lum",
      students: el.studentGroups?.map((sg) => sg.students) || [],
      student_count: el.studentGroups?.length || 0,
    }));

    return {
      success: true,
      data: dataFormatter,
    };
  }

  async createTeacher(payload: CreateTeacherDto, filename?: string) {
    try {
      // Filial id'sini eng boshida olamiz: tanlanmagan bo'lsa 400 qaytadi
      const branchId = currentBranchId();

      // Telefon mavjudligini tekshirish (telefon filial ichida unikal)
      const existTeacher = await this.prisma.teacher.findFirst({
        where: { phone: payload.phone },
      });
      if (existTeacher) {
        throw new ConflictException("Teacher with this phone already exists");
      }

      // Login butun tizimda unikal (admin, o'qituvchi, talaba)
      const username = normalizeUsername(payload.username);
      await assertUsernameFree(this.prisma.$raw(), username);

      // Guruhlar shu filialniki ekanini tekshirish (tenant filtri boshqa filial guruhini ko'rsatmaydi)
      if (payload.groups?.length) {
        const ids = [...new Set(payload.groups)];
        const existingGroups = await this.prisma.group.findMany({
          where: { id: { in: ids } },
          select: { id: true },
        });
        if (existingGroups.length !== ids.length) {
          const foundIds = existingGroups.map((g) => g.id);
          const missingIds = ids.filter((id) => !foundIds.includes(id));
          throw new NotFoundException(`Guruhlar topilmadi: ${missingIds.join(", ")}`);
        }
      }

      // Parolni admin o'zi belgilaydi
      const hashPass = await bcrypt.hash(payload.password, 10);

      // Teacher yaratish
      const newTeacher = await this.prisma.teacher.create({
        data: {
        created_by_user_id: currentUserId(),
          full_name: payload.full_name,
          username,
          photo: filename ?? null,
          phone: payload.phone,
          birth_date: payload.birth_date ? new Date(payload.birth_date) : null,
          password: hashPass,
          address: payload.address,
          branch_id: branchId,
          groupTeachers: payload.groups?.length
            ? {
                create: [...new Set(payload.groups)].map((groupId) => ({
                  group: { connect: { id: groupId } },
                })),
              }
            : undefined,
        },
      });

      return {
        success: true,
        message: "Teacher created successfully",
        data: {
          id: newTeacher.id,
          username: newTeacher.username,
          full_name: newTeacher.full_name,
          phone: newTeacher.phone,
        },
      };
    } catch (e) {
      // Xato bo'lsa, yuklangan rasm diskda yetim qolmasin
      this.removeUpload(filename);
      throw e;
    }
  }

  // 📝 UPDATE TEACHER
  async updateTeacher(id: number, payload: UpdateTeacherDto, photoFilename?: string) {
    try {
      const teacher = await this.prisma.teacher.findUnique({
        where: { id },
        include: { groupTeachers: true },
      });

      if (!teacher) throw new NotFoundException("O'qituvchi topilmadi");

      // Guruhlarni parse qilish (agar JSON string bo'lsa)
      let groupsArray: any = payload.groups;
      if (typeof groupsArray === "string") {
        try {
          groupsArray = JSON.parse(groupsArray);
        } catch (e) {
          groupsArray = [];
        }
      }

      // Faqat kelgan fieldlarni yangilash
      const updateData: any = {};

      if (payload.full_name !== undefined) updateData.full_name = payload.full_name;
      if (payload.birth_date !== undefined) updateData.birth_date = new Date(payload.birth_date);
      if (payload.address !== undefined) updateData.address = payload.address;

      if (payload.phone !== undefined && payload.phone !== teacher.phone) {
        const phoneTaken = await this.prisma.teacher.findFirst({
          where: { phone: payload.phone, NOT: { id } },
          select: { id: true },
        });
        if (phoneTaken) {
          throw new ConflictException("Bu telefon raqam allaqachon ro'yxatda bor");
        }
        updateData.phone = payload.phone;
      }

      if (payload.username !== undefined) {
        const username = normalizeUsername(payload.username);
        await assertUsernameFree(this.prisma.$raw(), username, { kind: "teacher", id });
        updateData.username = username;
      }

      if (payload.password) {
        updateData.password = await bcrypt.hash(payload.password, 10);
      }

      // Guruhlarni AVVAL tekshiramiz, keyin eski bog'lanishlarni o'chiramiz
      let newGroupIds: number[] | null = null;
      if (Array.isArray(groupsArray)) {
        newGroupIds = [...new Set<number>(groupsArray.map((g: any) => Number(g)))].filter(
          (g) => !isNaN(g) && g > 0,
        );
        if (newGroupIds.length > 0) {
          const existingGroups = await this.prisma.group.findMany({
            where: { id: { in: newGroupIds } },
            select: { id: true },
          });
          if (existingGroups.length !== newGroupIds.length) {
            throw new NotFoundException("Ba'zi guruhlar topilmadi");
          }
        }
      }

      // Surat yangilash
      if (photoFilename) {
        if (teacher.photo) {
          const oldPath = `./src/uploads/${teacher.photo}`;
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        }
        updateData.photo = photoFilename;
      }

      // Guruhlarni yangilash (hamma tekshiruv o'tgandan keyin)
      if (newGroupIds !== null) {
        await this.prisma.groupTeacher.deleteMany({ where: { teacher_id: id } });
        if (newGroupIds.length > 0) {
          await this.prisma.groupTeacher.createMany({
            data: newGroupIds.map((groupId) => ({
              group_id: groupId,
              teacher_id: id,
            })),
          });
        }
      }

      const updatedTeacher = await this.prisma.teacher.update({
        where: { id },
        data: updateData,
        include: {
          groupTeachers: {
            include: {
              group: true,
            },
          },
        },
      });

      // Parol xeshi javobda qaytmasin
      const { password, ...safeTeacher } = updatedTeacher;

      return {
        success: true,
        message: "Teacher updated successfully",
        data: safeTeacher,
      };
    } catch (e) {
      // Yangi rasm saqlanmay qolsa, diskda yetim qolmasin
      if (photoFilename) this.removeUpload(photoFilename);
      throw e;
    }
  }

  // 🗑️ DELETE TEACHER
  async deleteTeacher(id: number) {
    const teacher = await this.prisma.teacher.findUnique({
      where: { id },
      include: {
        groupTeachers: true, // Bog'langan guruhlarni ham olish
      },
    });

    if (!teacher) throw new NotFoundException("O'qituvchi topilmadi");

    if (await this.prisma.payroll.count({ where: { teacher_id: id } })) {
      throw new ConflictException("O'qituvchida oylik tarixi bor, o'chirib bo'lmaydi. Nofaol qiling.");
    }

    // Avval bog'langan groupTeachers larni o'chirish
    if (teacher.groupTeachers.length > 0) {
      await this.prisma.groupTeacher.deleteMany({
        where: { teacher_id: id },
      });
    }

    // Suratni o'chirish
    if (teacher.photo) {
      const path = `./src/uploads/${teacher.photo.split("/").pop()}`;
      if (fs.existsSync(path)) fs.unlinkSync(path);
    }

    return this.prisma.teacher.delete({ where: { id } });
  }
}