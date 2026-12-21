import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import { ThanksDto } from "./dto/team.dto";
import { TeacherBonusService } from "../bonus/teacher-bonus.service";

type Actor = { id: number; role: string };

/** Tug'ilgan sananing "OO-KK" qismi (sana yarim tunda saqlanadi — UTC bo'yicha olinadi) */
const md = (d: Date) => d.toISOString().slice(5, 10);

@Injectable()
export class TeamService {
  constructor(private prisma: PrismaService, private tbonus: TeacherBonusService) {}

  private isAdmin(a: Actor) {
    return a.role === "ADMIN" || a.role === "SUPERADMIN";
  }

  /** k kundan keyingi sana (YYYY-MM-DD) uchun tug'ilgan kunmi: 01-01 o'tkaziladi, 29-fevral kabisa bo'lmasa 28-fevralda */
  private isBirthday(birth: Date | null, key: string) {
    if (!birth) return false;
    const b = md(birth);
    if (b === "01-01") return false;
    const t = key.slice(5);
    if (b === t) return true;
    const y = Number(key.slice(0, 4));
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return b === "02-29" && !leap && t === "02-28";
  }

  /** Jamoa: ustozlar, tug'ilgan kunlar, rahmat devori */
  async team(actor: Actor) {
    const admin = this.isAdmin(actor);
    const meId = actor.role === "TEACHER" ? actor.id : null;
    const today = tashkentDateKey(new Date());

    const teachers = await this.prisma.teacher.findMany({
      where: { status: "active" },
      orderBy: { full_name: "asc" },
      select: {
        id: true, full_name: true, photo: true, phone: true, show_phone: true, birth_date: true,
        groupTeachers: {
          where: { status: "active", group: { status: { in: ["active", "planned"] } } },
          select: { group: { select: { id: true, courses: { select: { name: true } } } } },
        },
        _count: { select: { thanksReceived: true } },
      },
    });

    // Bugun va keyingi 7 kun
    const base = new Date(`${today}T00:00:00Z`);
    const keys = Array.from({ length: 8 }, (_, i) => {
      const d = new Date(base);
      d.setUTCDate(d.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    });
    const birthdays: any[] = [];
    keys.forEach((k, i) => {
      for (const t of teachers) {
        if (this.isBirthday(t.birth_date, k)) {
          birthdays.push({ teacher_id: t.id, full_name: t.full_name, photo: t.photo, date: k, in_days: i });
        }
      }
    });
    const bdayToday = new Set(birthdays.filter((b) => b.in_days === 0).map((b) => b.teacher_id));

    const data = teachers.map((t) => {
      const courses = [...new Set(t.groupTeachers.map((g) => g.group.courses?.name).filter(Boolean))];
      const isMe = t.id === meId;
      const phoneVisible = admin || isMe || t.show_phone;
      return {
        id: t.id,
        full_name: t.full_name,
        photo: t.photo,
        courses,
        groups_count: new Set(t.groupTeachers.map((g) => g.group.id)).size,
        phone: phoneVisible ? t.phone : null,
        show_phone: isMe || admin ? t.show_phone : undefined,
        thanks_count: t._count.thanksReceived,
        birthday_today: bdayToday.has(t.id),
        is_me: isMe,
      };
    });

    // Bugun men rahmat yozganlar (ustoz uchun kuniga 1 marta)
    const thankedToday = meId
      ? (
          await this.prisma.teacherThanks.findMany({
            where: { from_teacher_id: meId, day: today },
            select: { to_teacher_id: true },
          })
        ).map((x) => x.to_teacher_id)
      : [];

    // Admin: ustozlarning bonus balansi
    if (admin) {
      const bal = await this.tbonus.balances(data.map((d) => d.id));
      for (const d of data as any[]) d.bonus_balance = bal.get(d.id) ?? 0;
    }
    const best = await this.tbonus.lastBest(currentBranchId());

    return { success: true, data, birthdays, thanked_today: thankedToday, best, wall: await this.wall() };
  }

  /** Rahmat devori: oxirgi 30 ta */
  private async wall() {
    const rows = await this.prisma.teacherThanks.findMany({
      orderBy: { created_at: "desc" },
      take: 30,
      select: {
        id: true, reason: true, text: true, created_at: true, from_user_id: true,
        toTeacher: { select: { id: true, full_name: true, photo: true } },
        fromTeacher: { select: { id: true, full_name: true, photo: true } },
      },
    });
    const userIds = [...new Set(rows.map((r) => r.from_user_id).filter((x): x is number => !!x))];
    const users = userIds.length
      ? await this.prisma.$raw().user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, first_name: true, last_name: true },
        })
      : [];
    const uName = new Map(users.map((u) => [u.id, `${u.first_name} ${u.last_name}`.trim()]));
    return rows.map((r) => ({
      id: r.id,
      reason: r.reason,
      text: r.text,
      created_at: r.created_at,
      to: r.toTeacher,
      from: r.fromTeacher
        ? { type: "teacher", ...r.fromTeacher }
        : { type: "admin", id: r.from_user_id, full_name: uName.get(r.from_user_id!) ?? "Administratsiya", photo: null },
    }));
  }

  /** Rahmat yozish: o'ziga yo'q, ustoz bir ustozga kuniga 1 marta */
  async thank(actor: Actor, dto: ThanksDto) {
    const to = await this.prisma.teacher.findFirst({
      where: { id: dto.to_teacher_id, status: "active" },
      select: { id: true },
    });
    if (!to) throw new NotFoundException("Ustoz topilmadi");
    const isTeacher = actor.role === "TEACHER";
    if (!isTeacher && !this.isAdmin(actor)) throw new ForbiddenException();
    if (isTeacher && actor.id === to.id) throw new BadRequestException("O'zingizga rahmat yozib bo'lmaydi 🙂");

    const day = tashkentDateKey(new Date());
    if (isTeacher) {
      const dup = await this.prisma.teacherThanks.findFirst({
        where: { from_teacher_id: actor.id, to_teacher_id: to.id, day },
        select: { id: true },
      });
      if (dup) throw new ConflictException("Bugun bu ustozga rahmat yozgansiz. Ertaga yana yozishingiz mumkin");
    }
    const text = dto.text?.trim() || null;
    let created: { id: number };
    try {
      created = await this.prisma.teacherThanks.create({
        data: {
          branch_id: currentBranchId(),
          to_teacher_id: to.id,
          from_teacher_id: isTeacher ? actor.id : null,
          from_user_id: isTeacher ? null : actor.id,
          reason: dto.reason,
          text,
          day,
        },
        select: { id: true },
      });
    } catch (e: any) {
      if (e?.code === "P2002") {
        throw new ConflictException("Bugun bu ustozga rahmat yozgansiz. Ertaga yana yozishingiz mumkin");
      }
      throw e;
    }
    // Rahmat olgan ustozga +50 bonus so'm
    let fromName = "Administratsiya";
    if (isTeacher) {
      const me = await this.prisma.teacher.findFirst({ where: { id: actor.id }, select: { full_name: true } });
      fromName = me?.full_name ?? "Hamkasb";
    }
    await this.tbonus.onThanks(created.id, to.id, fromName);
    return { success: true, message: "Rahmat yuborildi 💐" };
  }

  /** Admin: noo'rin yozuvni o'chirish */
  async removeThanks(id: number) {
    const row = await this.prisma.teacherThanks.findFirst({ where: { id }, select: { id: true } });
    if (!row) throw new NotFoundException("Yozuv topilmadi");
    await this.prisma.teacherThanks.delete({ where: { id } });
    await this.tbonus.revoke(`tthanks:${id}`);
    return { success: true, message: "O'chirildi" };
  }

  /** Ustoz: telefonim jamoaga ko'rinsinmi */
  async setPhoneVisibility(teacherId: number, show: boolean) {
    await this.prisma.teacher.update({ where: { id: teacherId }, data: { show_phone: show } });
    return { success: true, show_phone: show };
  }

  /** Ustozning o'z sozlamasi (profil sahifasi uchun) */
  async myPhoneVisibility(teacherId: number) {
    const t = await this.prisma.teacher.findFirst({ where: { id: teacherId }, select: { show_phone: true } });
    return { success: true, show_phone: !!t?.show_phone };
  }

  /** Ustoz: mening bonuslarim */
  myBonus(teacherId: number) {
    return this.tbonus.my(teacherId);
  }

  /** Admin: ustozga qo'lda bonus */
  manualBonus(actor: Actor, teacherId: number, amount: number, note: string) {
    return this.tbonus.manual(teacherId, amount, note, actor, currentBranchId());
  }
}
