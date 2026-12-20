import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { examReward } from "src/modules/bonus/bonus.rules";
import { ExamDto, GradeItemDto } from "./dto/exam.dto";

type Actor = { id: number; role: string };
type Tx = Prisma.TransactionClient;

/** Talaba ko'radigan holat */
type RosterState = "waiting" | "returned" | "graded" | "not_done" | "no_score";

@Injectable()
export class ExamsService {
  constructor(private prisma: PrismaService) {}

  private db() {
    return this.prisma.$raw();
  }

  // ───────── Ruxsatlar ─────────

  /** Ustoz — faqat o'z guruhi; admin — o'z filiali (tenant filtri) */
  private async staffGroup(groupId: number, actor: Actor) {
    if (actor.role === "TEACHER") {
      const gt = await this.db().groupTeacher.findFirst({
        where: { group_id: groupId, teacher_id: actor.id, status: "active" },
        select: { group: { select: { id: true, branch_id: true, name: true } } },
      });
      if (!gt) throw new ForbiddenException("Siz bu guruhning ustozi emassiz");
      return gt.group;
    }
    const g = await this.prisma.group.findFirst({ where: { id: groupId }, select: { id: true, branch_id: true, name: true } });
    if (!g) throw new NotFoundException("Guruh topilmadi");
    return g;
  }

  private async staffExam(examId: number, actor: Actor) {
    const exam = await this.db().exam.findFirst({ where: { id: examId, is_active: true } });
    if (!exam) throw new NotFoundException("Imtihon topilmadi");
    await this.staffGroup(exam.group_id, actor);
    return exam;
  }

  private validateTimes(dto: ExamDto) {
    const s = new Date(dto.start_at);
    const e = new Date(dto.end_at);
    if (e <= s) throw new BadRequestException("Tugash vaqti boshlanishdan keyin bo'lsin");
    return { start_at: s, end_at: e };
  }

  private async audit(tx: Tx, branchId: number, actor: Actor, action: string, id: number, after?: object) {
    await tx.auditLog.create({
      data: {
        branch_id: branchId, actor_id: actor.id, actor_role: actor.role, action, entity: "Exam", entity_id: id,
        after: after ? JSON.parse(JSON.stringify(after)) : undefined,
      },
    });
  }

  /** Imtihon bonusi: 90+ → +300, 75+ → +150 (ball o'zgarsa to'g'rilanadi) */
  private async setBonus(tx: Tx, exam: { id: number; group_id: number; branch_id: number; title: string; max_score: number },
    studentId: number, score: number | null, actor: Actor) {
    const key = `exam:${exam.id}:${studentId}`;
    const amount = score === null ? 0 : examReward(score, exam.max_score);
    const old = await tx.bonusTransaction.findUnique({ where: { source_key: key } });
    if (!amount) {
      if (old) await tx.bonusTransaction.delete({ where: { id: old.id } });
      return;
    }
    const note = `Imtihon: ${exam.title} — ${score} ball`;
    if (old) {
      if (old.amount !== amount || old.note !== note) {
        await tx.bonusTransaction.update({ where: { id: old.id }, data: { amount, note } });
      }
    } else {
      await tx.bonusTransaction.create({
        data: {
          branch_id: exam.branch_id, student_id: studentId, group_id: exam.group_id, amount, kind: "EXAM",
          source_key: key, note, created_by: actor.id,
        },
      });
    }
  }

  // ───────── Ustoz / admin ─────────

  async listForGroup(groupId: number, actor: Actor) {
    await this.staffGroup(groupId, actor);
    const exams = await this.db().exam.findMany({
      where: { group_id: groupId, is_active: true },
      orderBy: { start_at: "desc" },
      include: { results: { select: { status: true, score: true } } },
    });
    const members = await this.db().studentGroup.count({ where: { group_id: groupId, status: "active" } });
    const now = new Date();
    return {
      success: true,
      data: exams.map(({ results, ...e }) => {
        const graded = results.filter((r) => r.status === "GRADED");
        return {
          ...e,
          state: now < e.start_at ? "upcoming" : now <= e.end_at ? "open" : "closed",
          counts: {
            students: members,
            submitted: results.filter((r) => r.status === "SUBMITTED").length,
            returned: results.filter((r) => r.status === "RETURNED").length,
            graded: graded.length,
            passed: graded.filter((r) => (r.score ?? 0) >= e.pass_score).length,
          },
          avg: graded.length ? Math.round(graded.reduce((a, r) => a + (r.score ?? 0), 0) / graded.length) : null,
        };
      }),
    };
  }

  async create(groupId: number, dto: ExamDto, actor: Actor) {
    const g = await this.staffGroup(groupId, actor);
    const t = this.validateTimes(dto);
    return this.db().$transaction(async (tx) => {
      const exam = await tx.exam.create({
        data: {
          branch_id: g.branch_id, group_id: g.id, title: dto.title.trim(), description: dto.description?.trim() || null,
          mode: dto.mode, ...t, pass_score: dto.pass_score ?? 60, created_by: actor.id, created_role: actor.role,
        },
      });
      await this.audit(tx, g.branch_id, actor, "exam.create", exam.id, exam);
      return { success: true, message: "Imtihon yaratildi", data: exam };
    });
  }

  async update(examId: number, dto: ExamDto, actor: Actor) {
    const exam = await this.staffExam(examId, actor);
    const t = this.validateTimes(dto);
    return this.db().$transaction(async (tx) => {
      const upd = await tx.exam.update({
        where: { id: examId },
        data: {
          title: dto.title.trim(), description: dto.description?.trim() || null, mode: dto.mode, ...t,
          pass_score: dto.pass_score ?? exam.pass_score,
        },
      });
      await this.audit(tx, exam.branch_id, actor, "exam.update", examId, { before: exam, after: upd });
      return { success: true, message: "Imtihon saqlandi", data: upd };
    });
  }

  /** O'chirish (yashirish): shu imtihon uchun berilgan bonuslar ham olib tashlanadi */
  async remove(examId: number, actor: Actor) {
    const exam = await this.staffExam(examId, actor);
    return this.db().$transaction(async (tx) => {
      await tx.exam.update({ where: { id: examId }, data: { is_active: false } });
      await tx.bonusTransaction.deleteMany({ where: { source_key: { startsWith: `exam:${examId}:` } } });
      await this.audit(tx, exam.branch_id, actor, "exam.delete", examId);
      return { success: true, message: "Imtihon o'chirildi" };
    });
  }

  /** Imtihon va guruh talabalari ro'yxati (natijalari bilan) */
  async detail(examId: number, actor: Actor) {
    const exam = await this.staffExam(examId, actor);
    const db = this.db();
    const members = await db.studentGroup.findMany({
      where: { group_id: exam.group_id, status: "active" },
      select: { student_id: true },
    });
    const results = await db.examResult.findMany({ where: { exam_id: examId } });
    const ids = [...new Set([...members.map((m) => m.student_id), ...results.map((r) => r.student_id)])];
    const students = await db.student.findMany({
      where: { id: { in: ids } },
      select: { id: true, full_name: true, photo: true, phone: true },
      orderBy: { full_name: "asc" },
    });
    const byStudent = new Map(results.map((r) => [r.student_id, r]));
    const now = new Date();
    const roster = students.map((s) => {
      const r = byStudent.get(s.id) ?? null;
      let state: RosterState;
      if (r?.status === "GRADED") state = "graded";
      else if (r?.status === "RETURNED") state = "returned";
      else if (r?.status === "SUBMITTED") state = "waiting";
      else state = exam.mode === "ONLINE" && now > exam.end_at ? "not_done" : "no_score";
      return { student: s, result: r, state, passed: r?.status === "GRADED" ? (r.score ?? 0) >= exam.pass_score : null };
    });
    return {
      success: true,
      data: { ...exam, state: now < exam.start_at ? "upcoming" : now <= exam.end_at ? "open" : "closed", roster },
    };
  }

  /** Ball qo'yish (bir nechta talabaga birdan). Onlayn imtihonda ham fayl kutmasdan qo'yish mumkin */
  async grade(examId: number, grades: GradeItemDto[], actor: Actor) {
    const exam = await this.staffExam(examId, actor);
    if (new Date() < exam.start_at) throw new BadRequestException("Imtihon hali boshlanmagan");
    const db = this.db();
    const allowed = new Set(
      (await db.studentGroup.findMany({ where: { group_id: exam.group_id }, select: { student_id: true } })).map((m) => m.student_id),
    );
    for (const g of grades) {
      if (!allowed.has(g.student_id)) throw new BadRequestException(`Talaba (id ${g.student_id}) bu guruhda emas`);
      if (g.score > exam.max_score) throw new BadRequestException(`Ball ${exam.max_score} dan oshmaydi`);
    }
    return db.$transaction(async (tx) => {
      for (const g of grades) {
        const data = {
          status: "GRADED" as const, score: g.score, comment: g.comment?.trim() || null,
          graded_by: actor.id, graded_role: actor.role, graded_at: new Date(),
        };
        await tx.examResult.upsert({
          where: { exam_id_student_id: { exam_id: examId, student_id: g.student_id } },
          update: data,
          create: { branch_id: exam.branch_id, exam_id: examId, student_id: g.student_id, ...data },
        });
        await this.setBonus(tx, exam, g.student_id, g.score, actor);
      }
      await this.audit(tx, exam.branch_id, actor, "exam.grade", examId, { grades });
      return { success: true, message: `${grades.length} ta talabaga ball qo'yildi` };
    });
  }

  /** Onlayn javobni qayta ishlashga qaytarish (bonus olib tashlanadi) */
  async returnAnswer(examId: number, studentId: number, comment: string, actor: Actor) {
    const exam = await this.staffExam(examId, actor);
    if (exam.mode !== "ONLINE") throw new BadRequestException("Faqat onlayn imtihonda qaytarish mumkin");
    const db = this.db();
    const r = await db.examResult.findUnique({ where: { exam_id_student_id: { exam_id: examId, student_id: studentId } } });
    if (!r || !r.submitted_at) throw new BadRequestException("Talaba hali javob yubormagan");
    return db.$transaction(async (tx) => {
      await tx.examResult.update({
        where: { id: r.id },
        data: { status: "RETURNED", score: null, comment: comment.trim(), graded_by: actor.id, graded_role: actor.role, graded_at: new Date() },
      });
      await this.setBonus(tx, exam, studentId, null, actor);
      await this.audit(tx, exam.branch_id, actor, "exam.return", examId, { student_id: studentId, comment });
      return { success: true, message: "Javob qayta ishlashga qaytarildi" };
    });
  }

  // ───────── Talaba ─────────

  async myExams(studentId: number, groupId: number) {
    const db = this.db();
    const member = await db.studentGroup.findFirst({ where: { student_id: studentId, group_id: groupId, status: "active" } });
    if (!member) throw new ForbiddenException("Siz bu guruhda emassiz");
    const exams = await db.exam.findMany({
      where: { group_id: groupId, is_active: true },
      orderBy: { start_at: "desc" },
      include: { results: { where: { student_id: studentId } } },
    });
    const now = new Date();
    return {
      success: true,
      data: exams.map(({ results, created_by, created_role, ...e }) => {
        const r = results[0] ?? null;
        return {
          ...e,
          state: now < e.start_at ? "upcoming" : now <= e.end_at ? "open" : "closed",
          result: r && {
            status: r.status, score: r.status === "GRADED" ? r.score : null, comment: r.comment,
            answer_text: r.answer_text, answer_link: r.answer_link, file: r.file, submitted_at: r.submitted_at, graded_at: r.graded_at,
            passed: r.status === "GRADED" ? (r.score ?? 0) >= e.pass_score : null,
          },
        };
      }),
    };
  }

  async submit(studentId: number, examId: number, body: { answer_text?: string; answer_link?: string }, file: string | undefined, actor: Actor) {
    const db = this.db();
    const exam = await db.exam.findFirst({ where: { id: examId, is_active: true } });
    if (!exam) throw new NotFoundException("Imtihon topilmadi");
    if (exam.mode !== "ONLINE") throw new BadRequestException("Bu imtihon markazda o'tkaziladi, javob yuborilmaydi");
    const member = await db.studentGroup.findFirst({ where: { student_id: studentId, group_id: exam.group_id, status: "active" } });
    if (!member) throw new ForbiddenException("Siz bu guruhda emassiz");
    const now = new Date();
    if (now < exam.start_at) throw new BadRequestException("Imtihon hali boshlanmagan");
    if (now > exam.end_at) throw new BadRequestException("Imtihon vaqti tugagan");
    const text = body.answer_text?.trim() || null;
    const link = body.answer_link?.trim() || null;
    const old = await db.examResult.findUnique({ where: { exam_id_student_id: { exam_id: examId, student_id: studentId } } });
    if (old?.status === "GRADED") throw new BadRequestException("Javobingiz allaqachon baholangan");
    if (!text && !link && !file && !old?.file) throw new BadRequestException("Javob yozing, havola yoki fayl yuklang");
    return db.$transaction(async (tx) => {
      const data = {
        status: "SUBMITTED" as const, answer_text: text, answer_link: link, file: file ?? old?.file ?? null,
        submitted_at: now, score: null,
      };
      await tx.examResult.upsert({
        where: { exam_id_student_id: { exam_id: examId, student_id: studentId } },
        update: data,
        create: { branch_id: exam.branch_id, exam_id: examId, student_id: studentId, ...data },
      });
      await this.audit(tx, exam.branch_id, actor, "exam.submit", examId, { student_id: studentId });
      return { success: true, message: "Javobingiz yuborildi. Ustoz tekshiradi." };
    });
  }
}
