// src/modules/students/students.service.ts
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { CreateStudentDto } from "./dto/create.dto";
import * as bcrypt from "bcrypt";
import { Status, StudentStatus } from "@prisma/client";
import { PaginationDto } from "./dto/pagination.dto";
import { EmailService } from "src/common/email/email.service";
import { filterDto } from "./dto/search";
import { UpdateStudentDto } from "./dto/update.dto";
import { CreateHomeworkAnswerDto } from "./dto/createHomeworkAnswer.dto";
import { currentBranchId } from "src/common/tenant/tenant.context";
import {
  assertUsernameFree,
  normalizeUsername,
} from "src/common/utills/username";

@Injectable()
export class StudentsService {
  constructor(
    private prisma: PrismaService,
    private emailService: EmailService,
  ) {}

  // 1. getMyGroups
  async getMyGroups(currentUser: { id: number }) {
    const myGroups = await this.prisma.studentGroup.findMany({
      where: {
        student_id: currentUser.id,
      },
      select: {
        groups: {
          select: {
            id: true,
            name: true,
            status: true,
            start_date: true,
            week_day: true,
            start_time: true,
            courses: {
              select: {
                name: true,
                duration_hours: true,
              },
            },
            _count: {
              select: {
                groupTeachers: true,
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
          },
        },
      },
    });

    const formattedGroup = myGroups.map((el) => ({
      groupName: el.groups.name,
      courseName: el.groups.courses.name,
      teacherCount: el.groups._count.groupTeachers,
      startDate: el.groups.start_date,
      groupId: el.groups.id,
      status: el.groups.status,
      weekDay: el.groups.week_day,
      startTime: el.groups.start_time,
      teachers: el.groups.groupTeachers.map((teacher) => ({
        full_name: teacher.teacher.full_name,
        week_day: el.groups.week_day,
        role: "TEACHER",
        start_time: el.groups.start_time,
        duration_hours: el.groups.courses.duration_hours,
      })),
    }));

    return {
      success: true,
      data: formattedGroup,
    };
  }

  // 2. getAllStudents
  async getAllStudents(pagination: PaginationDto, search: filterDto) {
    const { page, limit } = pagination;
    const { full_name, phone, status } = search;
    let searchWhere = {};

    if (status) {
      searchWhere["status"] = status;
    } else {
      searchWhere["status"] = "active"; // default
    }

    if (full_name) searchWhere["full_name"] = full_name;
    if (phone) searchWhere["phone"] = phone;

    const students = await this.prisma.student.findMany({
      where: searchWhere,
      select: {
        id: true,
        full_name: true,
        username: true,
        phone: true,
        photo: true,
        email: true,
        address: true,
        birth_date: true,
        created_at: true,
        status: true,
        studentGroups: {
          select: {
            groups: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
      skip: (limit ? +limit : 10) * ((page ? +page : 1) - 1),
      take: limit ? +limit : 10,
      orderBy: {
        created_at: "desc",
      },
    });

    const total = await this.prisma.student.count({
      where: searchWhere,
    });

    const formattedStudents = students.map((student) => {
      return {
        id: student.id,
        full_name: student.full_name,
        username: student.username,
        photo: student.photo,
        phone: student.phone,
        email: student.email,
        status: student.status,
        address: student.address,
        birth_date: student.birth_date,
        created_at: student.created_at,
        groups: student.studentGroups.map((group) => group.groups),
      };
    });

    return {
      success: true,
      data: formattedStudents,
      meta: {
        total,
        page: page ? +page : 1,
        limit: limit ? +limit : 10,
        totalPages: Math.ceil(total / (limit ? +limit : 10)),
      },
    };
  }

  // 3. createStudent
  async createStudent(payload: CreateStudentDto, filename?: string) {
    const { groups } = payload;
    const username = normalizeUsername(payload.username);

    const existStudent = await this.prisma.student.findFirst({
      where: {
        OR: [{ phone: payload.phone }, { email: payload.email }],
      },
    });

    if (existStudent) {
      throw new ConflictException(
        "Student with this phone or email already exists",
      );
    }

    await assertUsernameFree(this.prisma.$raw(), username);

    const hashPass = await bcrypt.hash(payload.password, 10);

    const student = await this.prisma.student.create({
      data: {
        full_name: payload.full_name,
        username,
        photo: filename ?? null,
        phone: payload.phone,
        birth_date: new Date(payload.birth_date),
        email: payload.email,
        password: hashPass,
        address: payload.address,
        branch_id: currentBranchId(),
      },
    });

    if (groups && groups.length > 0) {
      const validGroups = groups.filter((id) => !isNaN(id) && id > 0);
      if (validGroups.length > 0) {
        await this.prisma.studentGroup.createMany({
          data: validGroups.map((group_id) => ({
            student_id: student.id,
            group_id,
          })),
        });
      }
    }

    return {
      success: true,
      message: "Student created successfully",
      data: {
        id: student.id,
        full_name: student.full_name,
        username: student.username,
        email: student.email,
        phone: student.phone,
        groups: groups ?? [],
      },
    };
  }

  // 4. getStudentById
  async getStudentById(id: number) {
    const student = await this.prisma.student.findUnique({
      where: { id, status: StudentStatus.active },
      select: {
        id: true,
        full_name: true,
        username: true,
        phone: true,
        photo: true,
        email: true,
        address: true,
        birth_date: true,
        studentGroups: {
          where: { status: Status.active },
          include: {
            groups: {
              include: {
                courses: true,
                rooms: true,
              },
            },
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }

    return {
      success: true,
      data: student,
    };
  }

  // 5. updateStudent
  async updateStudent(
    id: number,
    payload: UpdateStudentDto,
    filename?: string,
  ) {
    const { groups } = payload;

    const student = await this.prisma.student.findUnique({
      where: { id },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }

    const updateData: any = {};

    if (payload.username) {
      const username = normalizeUsername(payload.username);
      if (username !== student.username) {
        await assertUsernameFree(this.prisma.$raw(), username, {
          kind: "student",
          id,
        });
        updateData.username = username;
      }
    }

    if (payload.full_name) updateData.full_name = payload.full_name;
    if (payload.email) updateData.email = payload.email;
    if (payload.phone) updateData.phone = payload.phone;
    if (payload.address) updateData.address = payload.address;
    if (payload.status) updateData.status = payload.status;
    if (payload.birth_date)
      updateData.birth_date = new Date(payload.birth_date);
    if (filename) updateData.photo = filename;

    if (payload.password) {
      updateData.password = await bcrypt.hash(payload.password, 10);
    }

    const { password: _pw, ...updatedStudent } =
      await this.prisma.student.update({
        where: { id },
        data: updateData,
      });

    if (groups && Array.isArray(groups)) {
      await this.prisma.studentGroup.deleteMany({ where: { student_id: id } });
      const validGroups = groups.filter((gId) => !isNaN(gId) && gId > 0);
      if (validGroups.length > 0) {
        await this.prisma.studentGroup.createMany({
          data: validGroups.map((group_id) => ({ student_id: id, group_id })),
        });
      }
    }

    return {
      success: true,
      message: "Student updated successfully",
      data: updatedStudent,
    };
  }

  async toggleStatus(id: number, status: StudentStatus) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException(`Student topilmadi`);

    return this.prisma.student.update({
      where: { id },
      data: { status },
    });
  }

  // 6. deleteStudent
  async deleteStudent(id: number) {
    const student = await this.prisma.student.findUnique({
      where: { id },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }

    await this.prisma.student.update({
      where: { id },
      data: { status: StudentStatus.inactive },
    });

    if (student.photo) {
      const fs = require("fs");
      const path = `./src/uploads/${student.photo}`;
      if (fs.existsSync(path)) {
        fs.unlinkSync(path);
      }
    }

    return {
      success: true,
      message: "Student deleted successfully",
    };
  }

  // 7. searchStudents
  async searchStudents(search: string) {
    const students = await this.prisma.student.findMany({
      where: {
        status: StudentStatus.active,
        full_name: {
          contains: search,
          mode: "insensitive",
        },
      },
      select: {
        id: true,
        full_name: true,
        username: true,
        phone: true,
        email: true,
        photo: true,
      },
      take: 10,
    });

    return {
      success: true,
      data: students,
    };
  }

  async createHomeworkAnswer(
    homeworkId: number,
    currentUser: { id: number },
    payload: CreateHomeworkAnswerDto,
    filenames: string[] = [],
  ) {
    const existHomework = await this.prisma.homework.findFirst({
      where: {
        id: homeworkId,
      },
    });
    if (!existHomework) {
      throw new NotFoundException("Homework not found with this id");
    }

    const isMember = await this.prisma.studentGroup.findFirst({
      where: {
        student_id: currentUser.id,
        group_id: existHomework.group_id,
        status: "active",
      },
    });
    if (!isMember) {
      throw new NotFoundException("Homework not found with this id");
    }

    const existHomeworkAnswer =
      await this.prisma.homeworkAnswerStudent.findFirst({
        where: {
          homework_id: homeworkId,
          student_id: currentUser.id,
        },
      });

    if (existHomeworkAnswer) {
      throw new ConflictException("You have already answered this homework");
    }

    await this.prisma.homeworkAnswerStudent.create({
      data: {
        homework_id: homeworkId,
        student_id: currentUser.id,
        title: payload.title,
        file: filenames.length ? JSON.stringify(filenames) : null,
      },
    });

    return {
      success: true,
      message: "Homework answer recorded",
    };
  }
}