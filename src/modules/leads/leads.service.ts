import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { LeadStatus, Prisma } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { normalizeUzPhone } from "src/common/validators/uz-phone";
import { lessonDateValue, tashkentDateKey, timeForDay } from "src/common/utils/lesson-time";
import { LeadDto, LeadLostDto, LeadTrialDto } from "./dto/lead.dto";

type Actor = { id: number; role: string };

const LEAD_SELECT = {
  id: true, full_name: true, phone: true, age: true, wish: true, source: true, note: true,
  status: true, trial_date: true, lost_reason: true, created_at: true, updated_at: true,
  course_id: true, trial_group_id: true, student_id: true,
  course: { select: { id: true, name: true } },
  trialGroup: { select: { id: true, name: true, start_time: true, day_times: true } },
  student: { select: { id: true, full_name: true, status: true } },
} satisfies Prisma.LeadSelect;

const WEEK_DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const dayOf = (iso: string) => WEEK_DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];

@Injectable()
export class LeadsService {
  constructor(private prisma: PrismaService) {}

  private async audit(
    tx: Prisma.TransactionClient, actor: Actor, action: string, id: number, before: unknown, after: unknown,
  ) {
    await tx.auditLog.create({
      data: {
        branch_id: currentBranchId(), actor_id: actor.id, actor_role: actor.role, action,
        entity: "Lead", entity_id: id,
        before: (before ?? undefined) as any, after: (after ?? undefined) as any,
      },
    });
  }

  private async load(id: number) {
    const lead = await this.prisma.lead.findFirst({ where: { id }, select: LEAD_SELECT });
    if (!lead) throw new NotFoundException("Ariza topilmadi");
    return lead;
  }

  /** Probniyga yozilganlar uchun: probniy belgisi qo'yildimi va keyin haqiqiy darsga keldimi */
  private async trialProgress(leads: { id: number; student_id: number | null; trial_group_id: number | null }[]) {
    const pairs = leads.filter((l) => l.student_id && l.trial_group_id);
    const out = new Map<number, { trial_marked: boolean; real_started: boolean; in_group: boolean }>();
    if (!pairs.length) return out;
    const rows = await this.prisma.attendance.findMany({
      where: {
        student_id: { in: pairs.map((p) => p.student_id!) },
        lesson: { group_id: { in: pairs.map((p) => p.trial_group_id!) }, status: "active" },
      },
      select: { student_id: true, isPresent: true, is_trial: true, lesson: { select: { group_id: true } } },
    });
    const members = await this.prisma.studentGroup.findMany({
      where: {
        student_id: { in: pairs.map((p) => p.student_id!) },
        group_id: { in: pairs.map((p) => p.trial_group_id!) },
        status: "active",
      },
      select: { student_id: true, group_id: true },
    });
    const active = new Set(members.map((m) => `${m.student_id}:${m.group_id}`));
    for (const l of pairs) {
      const mine = rows.filter((r) => r.student_id === l.student_id && r.lesson.group_id === l.trial_group_id);
      out.set(l.id, {
        trial_marked: mine.some((r) => r.is_trial),
        real_started: mine.some((r) => r.isPresent && !r.is_trial),
        in_group: active.has(`${l.student_id}:${l.trial_group_id}`),
      });
    }
    return out;
  }

  private shape(l: any, progress?: { trial_marked: boolean; real_started: boolean; in_group: boolean }) {
    const trialIso = l.trial_date ? tashkentDateKey(l.trial_date) : null;
    return {
      ...l,
      trial_date: trialIso,
      trial_time: trialIso && l.trialGroup ? timeForDay(l.trialGroup, dayOf(trialIso)) : null,
      trialGroup: l.trialGroup ? { id: l.trialGroup.id, name: l.trialGroup.name } : null,
      ...(progress ?? { trial_marked: false, real_started: false, in_group: false }),
    };
  }

  async list(status?: string, q?: string) {
    const where: Prisma.LeadWhereInput = {};
    if (status && (Object.values(LeadStatus) as string[]).includes(status)) where.status = status as LeadStatus;
    const s = q?.trim();
    if (s) {
      const digits = s.replace(/\D/g, "");
      where.OR = [
        { full_name: { contains: s, mode: "insensitive" } },
        ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
      ];
    }
    const [leads, counts] = await Promise.all([
      this.prisma.lead.findMany({ where, select: LEAD_SELECT, orderBy: { updated_at: "desc" }, take: 500 }),
      this.prisma.lead.groupBy({ by: ["status"], _count: { _all: true } }),
    ]);
    const progress = await this.trialProgress(leads);
    return {
      success: true,
      data: {
        leads: leads.map((l) => this.shape(l, progress.get(l.id))),
        counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      },
    };
  }

  /** Bir xil telefon: boshqa arizalar va tizimdagi o'quvchi */
  async checkPhone(phoneRaw: string, exceptId?: number) {
    const phone = normalizeUzPhone(phoneRaw) as string;
    if (!/^\+998\d{9}$/.test(phone ?? "")) return { success: true, data: { leads: [], student: null } };
    const [leads, student] = await Promise.all([
      this.prisma.lead.findMany({
        where: { phone, ...(exceptId ? { id: { not: exceptId } } : {}) },
        select: { id: true, full_name: true, status: true, created_at: true, course: { select: { name: true } } },
        orderBy: { created_at: "desc" },
      }),
      this.prisma.student.findFirst({
        where: { phone },
        select: {
          id: true, full_name: true, status: true,
          studentGroups: { where: { status: "active" }, select: { groups: { select: { id: true, name: true } } } },
        },
      }),
    ]);
    return {
      success: true,
      data: {
        leads,
        student: student
          ? { id: student.id, full_name: student.full_name, status: student.status, groups: student.studentGroups.map((g) => g.groups) }
          : null,
      },
    };
  }

  private clean(dto: LeadDto) {
    return {
      full_name: dto.full_name.trim(),
      phone: dto.phone,
      age: dto.age ?? null,
      course_id: dto.course_id ?? null,
      wish: dto.wish?.trim() || null,
      source: dto.source ?? "OTHER",
      note: dto.note?.trim() || null,
    };
  }

  async create(dto: LeadDto, actor: Actor) {
    const data = this.clean(dto);
    return this.prisma.$raw().$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: { ...data, branch_id: currentBranchId(), created_by: actor.id },
        select: LEAD_SELECT,
      });
      await this.audit(tx, actor, "lead.create", lead.id, null, data);
      return { success: true, message: "Ariza qo'shildi", data: this.shape(lead) };
    });
  }

  async update(id: number, dto: LeadDto, actor: Actor) {
    const before = await this.load(id);
    const data = this.clean(dto);
    return this.prisma.$raw().$transaction(async (tx) => {
      const lead = await tx.lead.update({ where: { id }, data: { ...data, updated_at: new Date() }, select: LEAD_SELECT });
      await this.audit(tx, actor, "lead.update", id, this.clean(before as any), data);
      return { success: true, message: "Ariza saqlandi", data: this.shape(lead) };
    });
  }

  /**
   * Probniyga yozish: o'quvchi (yangi yaratilgan yoki tizimda bor) probniy guruhiga qo'shiladi.
   * To'lov chiqmaydi: hali haqiqiy darsga kelmagan o'quvchida qarz yo'q.
   */
  async trial(id: number, dto: LeadTrialDto, actor: Actor) {
    const lead = await this.load(id);
    if (lead.status === "JOINED") throw new BadRequestException("Bu ariza allaqachon o'quvchi bo'lgan");
    const student = dto.student_id
      ? await this.prisma.student.findFirst({ where: { id: dto.student_id }, select: { id: true, status: true } })
      : await this.prisma.student.findFirst({ where: { phone: lead.phone }, select: { id: true, status: true } });
    if (!student) throw new BadRequestException("Avval o'quvchini yarating");
    if (student.status !== "active") throw new BadRequestException("O'quvchi arxivda. Avval uni arxivdan qaytaring");
    const group = await this.prisma.group.findFirst({
      where: { id: dto.group_id, status: "active" }, select: { id: true, name: true },
    });
    if (!group) throw new BadRequestException("Guruh topilmadi");
    const trialIso = dto.trial_date.slice(0, 10);

    return this.prisma.$raw().$transaction(async (tx) => {
      const member = await tx.studentGroup.findFirst({
        where: { student_id: student.id, group_id: group.id }, select: { id: true, status: true },
      });
      const now = new Date();
      let joinedGroup = false;
      if (!member) {
        await tx.studentGroup.create({ data: { student_id: student.id, group_id: group.id } });
        joinedGroup = true;
      } else if (member.status !== "active") {
        await tx.studentGroup.update({
          where: { id: member.id },
          data: { status: "active", left_at: null, left_reason: null, update_at: now },
        });
        joinedGroup = true;
      }
      const updated = await tx.lead.update({
        where: { id },
        data: {
          status: "TRIAL", student_id: student.id, trial_group_id: group.id,
          trial_date: lessonDateValue(trialIso), lost_reason: null, updated_at: now,
        },
        select: LEAD_SELECT,
      });
      await this.audit(tx, actor, "lead.trial", id,
        { status: lead.status, trial_group_id: lead.trial_group_id, student_id: lead.student_id },
        { status: "TRIAL", trial_group_id: group.id, trial_date: trialIso, student_id: student.id, added_to_group: joinedGroup });
      return { success: true, message: `Probniyga yozildi: "${group.name}", ${trialIso}`, data: this.shape(updated) };
    });
  }

  async joined(id: number, actor: Actor) {
    const lead = await this.load(id);
    if (!lead.student_id) throw new BadRequestException("Avval probniyga yozing yoki o'quvchini bog'lang");
    if (lead.trial_group_id) {
      const inGroup = await this.prisma.studentGroup.findFirst({
        where: { student_id: lead.student_id, group_id: lead.trial_group_id, status: "active" }, select: { id: true },
      });
      if (!inGroup) throw new BadRequestException("O'quvchi guruhda emas. Avval qayta probniyga yozing");
    }
    return this.prisma.$raw().$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id }, data: { status: "JOINED", lost_reason: null, updated_at: new Date() }, select: LEAD_SELECT,
      });
      await this.audit(tx, actor, "lead.joined", id, { status: lead.status }, { status: "JOINED" });
      return { success: true, message: "Qoldi: o'quvchi bo'ldi", data: this.shape(updated) };
    });
  }

  async lost(id: number, dto: LeadLostDto, actor: Actor) {
    const lead = await this.load(id);
    const reason = dto.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Sababini yozing (kamida 3 ta belgi)");
    return this.prisma.$raw().$transaction(async (tx) => {
      let archived = false;
      if (dto.archive_from_group && lead.student_id && lead.trial_group_id) {
        const res = await tx.studentGroup.updateMany({
          where: { student_id: lead.student_id, group_id: lead.trial_group_id, status: "active" },
          data: {
            status: "inactive", left_at: new Date(), update_at: new Date(),
            left_reason: `Probniydan keyin qolmadi: ${reason}`.slice(0, 250),
          },
        });
        archived = res.count > 0;
      }
      const updated = await tx.lead.update({
        where: { id }, data: { status: "LOST", lost_reason: reason, updated_at: new Date() }, select: LEAD_SELECT,
      });
      await this.audit(tx, actor, "lead.lost", id, { status: lead.status }, { status: "LOST", reason, archived_from_group: archived });
      return {
        success: true,
        message: archived ? "Qolmadi: guruhdan arxivlandi" : "Qolmadi deb belgilandi",
        data: this.shape(updated),
      };
    });
  }

  /** Qayta ochish: probniy bo'lgan bo'lsa TRIAL ga, aks holda NEW ga (guruhga qaytarmaydi) */
  async reopen(id: number, actor: Actor) {
    const lead = await this.load(id);
    const status: LeadStatus = lead.trial_group_id && lead.student_id ? "TRIAL" : "NEW";
    return this.prisma.$raw().$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id }, data: { status, lost_reason: null, updated_at: new Date() }, select: LEAD_SELECT,
      });
      await this.audit(tx, actor, "lead.reopen", id, { status: lead.status, lost_reason: lead.lost_reason }, { status });
      return { success: true, message: "Ariza qayta ochildi", data: this.shape(updated) };
    });
  }

  /** Ustoz uchun: o'z guruhlariga probniyga yozilganlar (kecha va undan keyin) */
  async teacherTrials(actor: Actor) {
    const today = tashkentDateKey(new Date());
    const from = new Date(lessonDateValue(today).getTime() - 864e5);
    const leads = await this.prisma.lead.findMany({
      where: {
        status: "TRIAL",
        trial_date: { gte: from },
        trialGroup: { status: "active", groupTeachers: { some: { teacher_id: actor.id, status: "active" } } },
      },
      select: {
        id: true, full_name: true, age: true, phone: true, wish: true, note: true, trial_date: true,
        trialGroup: { select: { id: true, name: true, start_time: true, day_times: true, courses: { select: { name: true } } } },
      },
      orderBy: { trial_date: "asc" },
    });
    return {
      success: true,
      data: leads.map((l) => {
        const iso = tashkentDateKey(l.trial_date!);
        return {
          id: l.id, full_name: l.full_name, age: l.age, phone: l.phone, wish: l.wish, note: l.note,
          trial_date: iso, today: iso === today,
          time: timeForDay(l.trialGroup!, dayOf(iso)),
          group: { id: l.trialGroup!.id, name: l.trialGroup!.name }, course: l.trialGroup!.courses.name,
        };
      }),
    };
  }

  /**
   * Probniy natijalari: tanlangan oyda jurnalda "P" belgisi qo'yilganlar.
   * qoldi — probniydan keyin ✓ kelgan (yoki ariza "Qoldi"); qolmadi — guruhdan chiqarilgan (yoki ariza "Qolmadi");
   * kutilmoqda — qolganlari. Qo'ng'iroq ro'yxati: kutilmoqda va probniydan 7+ kun o'tgan.
   */
  async stats(monthRaw?: string) {
    const today = tashkentDateKey(new Date());
    const month = monthRaw && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthRaw) ? monthRaw : today.slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const from = lessonDateValue(`${month}-01`);
    const to = new Date(Date.UTC(y, m, 1));

    const trialMarks = await this.prisma.attendance.findMany({
      where: { is_trial: true, lesson: { status: "active", lesson_date: { gte: from, lt: to } } },
      select: {
        student_id: true,
        lesson: { select: { group_id: true, lesson_date: true } },
      },
    });
    // (o'quvchi, guruh) bo'yicha birinchi probniy sanasi
    const pairs = new Map<string, { student_id: number; group_id: number; date: string }>();
    for (const t of trialMarks) {
      const key = `${t.student_id}:${t.lesson.group_id}`;
      const d = tashkentDateKey(t.lesson.lesson_date);
      const cur = pairs.get(key);
      if (!cur || d < cur.date) pairs.set(key, { student_id: t.student_id, group_id: t.lesson.group_id, date: d });
    }
    const list = [...pairs.values()];
    const studentIds = [...new Set(list.map((p) => p.student_id))];
    const groupIds = [...new Set(list.map((p) => p.group_id))];

    const [groups, students, members, realAfter, leads] = await Promise.all([
          this.prisma.group.findMany({
            where: { id: { in: groupIds } },
            select: {
              id: true, name: true,
              courses: { select: { id: true, name: true } },
              groupTeachers: { where: { status: "active" }, select: { teacher: { select: { id: true, full_name: true } } } },
            },
          }),
          this.prisma.student.findMany({
            where: { id: { in: studentIds } },
            select: { id: true, full_name: true, phone: true, parent_phone: true },
          }),
          this.prisma.studentGroup.findMany({
            where: { student_id: { in: studentIds }, group_id: { in: groupIds } },
            select: { student_id: true, group_id: true, status: true, left_reason: true },
          }),
          this.prisma.attendance.findMany({
            where: {
              student_id: { in: studentIds }, isPresent: true, is_trial: false,
              lesson: { group_id: { in: groupIds }, status: "active" },
            },
            select: { student_id: true, lesson: { select: { group_id: true, lesson_date: true } } },
          }),
          this.prisma.lead.findMany({
            where: { student_id: { in: studentIds } },
            select: { id: true, student_id: true, trial_group_id: true, status: true, lost_reason: true, source: true },
          }),
        ]);

    const gMap = new Map(groups.map((g) => [g.id, g]));
    const sMap = new Map(students.map((s) => [s.id, s]));
    const memberMap = new Map(members.map((mm) => [`${mm.student_id}:${mm.group_id}`, mm]));
    const realMap = new Map<string, string>();
    for (const r of realAfter) {
      const key = `${r.student_id}:${r.lesson.group_id}`;
      const d = tashkentDateKey(r.lesson.lesson_date);
      const cur = realMap.get(key);
      if (!cur || d < cur) realMap.set(key, d);
    }
    const leadFor = (studentId: number, groupId: number) =>
      leads.find((l) => l.student_id === studentId && l.trial_group_id === groupId) ??
      leads.find((l) => l.student_id === studentId);

    const daysSince = (iso: string) =>
      Math.round((lessonDateValue(today).getTime() - lessonDateValue(iso).getTime()) / 864e5);

    const items = list.map((p) => {
      const key = `${p.student_id}:${p.group_id}`;
      const g = gMap.get(p.group_id);
      const st = sMap.get(p.student_id);
      const mem = memberMap.get(key);
      const lead = leadFor(p.student_id, p.group_id);
      const firstReal = realMap.get(key);
      let outcome: "joined" | "lost" | "pending" = "pending";
      if ((firstReal && firstReal >= p.date) || lead?.status === "JOINED") outcome = "joined";
      else if (lead?.status === "LOST" || (mem && mem.status !== "active")) outcome = "lost";
      return {
        student: st ? { id: st.id, full_name: st.full_name, phone: st.phone, parent_phone: st.parent_phone } : null,
        group: g ? { id: g.id, name: g.name } : null,
        course: g?.courses ?? null,
        teachers: g?.groupTeachers.map((t) => t.teacher) ?? [],
        trial_date: p.date,
        first_real: firstReal ?? null,
        outcome,
        reason: outcome === "lost" ? (lead?.lost_reason ?? mem?.left_reason ?? null) : null,
        lead_id: lead?.id ?? null,
        days_since: daysSince(p.date),
      };
    }).sort((a, b) => b.trial_date.localeCompare(a.trial_date));

    const summarize = (keyOf: (i: (typeof items)[number]) => { id: number; name: string }[]) => {
      const acc = new Map<number, { id: number; name: string; total: number; joined: number; lost: number; pending: number }>();
      for (const it of items) {
        for (const k of keyOf(it)) {
          const row = acc.get(k.id) ?? { id: k.id, name: k.name, total: 0, joined: 0, lost: 0, pending: 0 };
          row.total++;
          row[it.outcome]++;
          acc.set(k.id, row);
        }
      }
      return [...acc.values()]
        .map((r) => ({ ...r, rate: r.joined + r.lost ? Math.round((r.joined / (r.joined + r.lost)) * 100) : null }))
        .sort((a, b) => b.total - a.total);
    };

    const totals = {
      total: items.length,
      joined: items.filter((i) => i.outcome === "joined").length,
      lost: items.filter((i) => i.outcome === "lost").length,
      pending: items.filter((i) => i.outcome === "pending").length,
    };

    // Shu oyda kelgan arizalar: qayerdan va natijasi
    const monthLeads = await this.prisma.lead.groupBy({
      by: ["source", "status"],
      where: { created_at: { gte: new Date(`${month}-01T00:00:00+05:00`), lt: new Date(`${to.toISOString().slice(0, 7)}-01T00:00:00+05:00`) } },
      _count: { _all: true },
    });

    return {
      success: true,
      data: {
        month,
        totals: { ...totals, rate: totals.joined + totals.lost ? Math.round((totals.joined / (totals.joined + totals.lost)) * 100) : null },
        by_course: summarize((i) => (i.course ? [{ id: i.course.id, name: i.course.name }] : [])),
        by_teacher: summarize((i) => i.teachers.map((t) => ({ id: t.id, name: t.full_name }))),
        items,
        call_list: items.filter((i) => i.outcome === "pending" && i.days_since >= 7),
        leads_by_source: monthLeads.map((r) => ({ source: r.source, status: r.status, count: r._count._all })),
      },
    };
  }

}
