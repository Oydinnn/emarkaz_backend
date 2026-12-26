import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId, tenantStorage } from "src/common/tenant/tenant.context";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import { discountAmount, earned, monthBounds, plannedLessonCount } from "./finance.calc";
import { TelegramNotifyService, money, periodLabel } from "src/common/telegram/telegram-notify.service";
import { BonusService } from "src/modules/bonus/bonus.service";
import { tgEscape } from "src/common/telegram/telegram.service";
import {
  ApprovePayrollDto, CreateDiscountDto, CreateLessonCancelDto, CreatePaymentDto, SetExcusedDto, SetRateDto,
  SetTrialDto,
} from "./dto/finance.dto";

type Actor = { id: number; role: string };
type Tx = Prisma.TransactionClient;

const monthOf = (d: Date) => tashkentDateKey(d).slice(0, 7);
const currentMonth = () => monthOf(new Date());
const nextMonthOf = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
};
/** @db.Date ustunini "YYYY-MM-DD" ga (UTC yarim tun, kun siljimaydi) */
const toIso = (d: Date) => d.toISOString().slice(0, 10);
/** Paket kurs hisob kaliti: 1 -> "P0001". Oylik kurs kaliti "YYYY-MM" bilan aralashmaydi. */
const pkgKey = (n: number) => `P${String(n).padStart(4, "0")}`;
const isPkgKey = (k: string) => k.startsWith("P");
const activeDiscountWhere = (month: string) => ({
  cancelled_at: null,
  from_month: { lte: month },
  OR: [{ to_month: null }, { to_month: { gte: month } }],
});

/**
 * Tranzaksiyalar xom klient ($raw) bilan ishlaydi, shuning uchun har bir so'rovga
 * branch_id qo'lda qo'shiladi.
 */
@Injectable()
export class FinanceService {
  constructor(
    private prisma: PrismaService,
    private notify: TelegramNotifyService,
    private bonus: BonusService,
  ) {}

  /** Bir filialdagi pul amallari navbat bilan bajariladi (parallel to'lov yoki tasdiqlash buzmasin) */
  private transaction<T>(branchId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$raw().$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Branch" WHERE id = ${branchId} FOR UPDATE`;
        return fn(tx);
      },
      { timeout: 20000 },
    );
  }

  private async audit(
    tx: Tx, branchId: number, actor: Actor, action: string,
    entity: string, entityId: number, before?: object | null, after?: object | null,
  ) {
    const json = (v?: object | null) => (v ? JSON.parse(JSON.stringify(v)) : undefined);
    await tx.auditLog.create({
      data: {
        branch_id: branchId, actor_id: actor.id, actor_role: actor.role,
        action, entity, entity_id: entityId, before: json(before), after: json(after),
      },
    });
  }

  private async loadGroup(tx: Tx, branchId: number, groupId: number) {
    const group = await tx.group.findFirst({
      where: { id: groupId, branch_id: branchId },
      include: { courses: { select: { name: true, price: true, billing_type: true, package_lessons: true } } },
    });
    if (!group) throw new NotFoundException("Guruh topilmadi");
    return group;
  }

  /**
   * O'tgan oydagi sababli (S) darslar puli: shu oy to'lovidan ayriladi.
   * 1 dars = o'tgan oy (narx − chegirma) ÷ o'tgan oydagi dars kunlari. Faqat oylik kurslar.
   */
  /**
   * Oy hisobidan ayriladigan jami summa (credit_amount) va uning tarkibi:
   *  - excused: o'tgan oydagi sababli darslar puli;
   *  - join_off: oy o'rtasida qo'shilgan — qo'shilishdan oldingi darslar puli;
   *  - carry_in: o'tgan oydan ortib qolgan to'lov (keyingi oyga o'tadi).
   */
  private async creditFor(tx: Tx, branchId: number, studentId: number, groupId: number, month: string, depth = 0) {
    const exc = await this.excusedCredit(tx, branchId, studentId, groupId, month);
    const join = await this.joinShare(tx, branchId, studentId, groupId, month);
    const carry = depth < 24
      ? await this.carryIn(tx, branchId, studentId, groupId, month, depth)
      : { carry_in: 0, carry_from: null as string | null };
    return {
      credit_amount: exc.credit_amount + join.join_off + carry.carry_in,
      credit_from: exc.credit_from,
      credit_dates: exc.credit_dates,
      excused_amount: exc.credit_amount,
      ...join,
      ...carry,
    };
  }

  /** To'lov birinchi haqiqiy darsdan: undan oldingi darslar (va probniy) uchun to'lanmaydi */
  private async joinShare(tx: Tx, branchId: number, studentId: number, groupId: number, month: string) {
    const none = {
      join_off: 0, join_left: 0, join_planned: 0, join_date: null as string | null, join_pending: false,
      // true: talaba guruh ochilgan kundan bor (kech qo'shilmagan) — guruh oy o'rtasida ochilgan
      join_from_start: false, group_start: null as string | null,
    };
    const group = await this.loadGroup(tx, branchId, groupId);
    if (group.courses.billing_type !== "MONTHLY") return none;
    const rows = await tx.studentGroup.findMany({
      where: { student_id: studentId, group_id: groupId },
      select: { created_at: true, billing_from: true },
    });
    if (!rows.length || rows.some((r) => r.billing_from)) return none;
    // To'lov birinchi HAQIQIY darsdan (kelgan, probniy emas) hisoblanadi.
    // Tizimga keyinroq kiritilgan bo'lsa ham, oldinroq kelgan kuni olinadi.
    const first = await tx.attendance.findFirst({
      where: {
        student_id: studentId, isPresent: true, is_trial: false,
        lesson: { group_id: groupId, status: "active", is_extra: false },
      },
      orderBy: { lesson: { lesson_date: "asc" } },
      select: { lesson: { select: { lesson_date: true } } },
    });
    const firstIso = first ? toIso(first.lesson.lesson_date) : null;
    const createdIso = rows.map((r) => tashkentDateKey(r.created_at)).sort()[0];
    // Oldingi oyda haqiqiy darsga kelgan bo'lsa — shu oy to'liq
    if (firstIso && firstIso.slice(0, 7) < month) return none;
    // Shu oydan keyin qo'shilgan — bu oy uchun tegishli emas
    if (createdIso.slice(0, 7) > month) return none;
    // Oldingi oyda qo'shilgan, lekin hali haqiqiy darsga kelmagan (faqat probniy yoki umuman kelmagan).
    // Ehtiyot uchun: shu guruhda biror marta to'lov qilgan bo'lsa — oddiy o'quvchi, to'liq hisoblanadi
    if (createdIso.slice(0, 7) < month) {
      const anyPaid = await tx.payment.findFirst({
        where: { cancelled_at: null, charge: { student_id: studentId, group_id: groupId } },
        select: { id: true },
      });
      if (anyPaid) return none;
    }
    const joinIso = firstIso && firstIso.slice(0, 7) === month ? firstIso : null;

    const b = monthBounds(month);
    const cancels = await tx.lessonCancel.findMany({
      where: { group_id: groupId, date: { gte: new Date(`${b.first}T00:00:00.000Z`), lte: new Date(`${b.last}T00:00:00.000Z`) } },
      select: { date: true },
    });
    const cancelled = new Set(cancels.map((c) => toIso(c.date)));
    const startIso = toIso(group.start_date);
    // Oydagi darslar oyning 1-kunidan sanaladi (guruh oy o'rtasida ochilgan bo'lsa ham):
    // 1 dars narxi = oylik ÷ oydagi barcha dars kunlari
    const planned = plannedLessonCount(month, group.week_day, b.first, cancelled);
    if (planned <= 0) return none;
    // Hali birorta haqiqiy darsga kelmagan (faqat qo'shilgan yoki probniy) — shu oy uchun to'lov yo'q
    const left = joinIso
      ? plannedLessonCount(month, group.week_day, joinIso > startIso ? joinIso : startIso, cancelled)
      : 0;
    if (joinIso && left >= planned) return none;

    const charge = await tx.studentCharge.findUnique({
      where: { student_id_group_id_month: { student_id: studentId, group_id: groupId, month } },
    });
    const price = charge ? Number(charge.price) : Number(group.courses.price);
    const discount = charge
      ? Number(charge.discount_amount)
      : (await this.discountFor(tx, studentId, groupId, month, price)).discount_amount;
    const net = Math.max(0, price - discount);
    // Guruh ochilgandan o'quvchi kelgan kungacha birorta dars o'tib ketmagan bo'lsa —
    // u guruh ochilgandan beri bor (kech qo'shilmagan). Ochilish sanasi dars kuni bo'lmasa ham to'g'ri
    const fromStart = !!joinIso && left === plannedLessonCount(month, group.week_day, startIso, cancelled);
    return {
      join_off: Math.round((net * (planned - left)) / planned),
      join_left: left, join_planned: planned, join_date: joinIso ?? createdIso, join_pending: !joinIso,
      // group_start: guruhning birinchi dars kuni (bazadagi ochilish sanasi dars kuni bo'lmasligi mumkin)
      join_from_start: fromStart, group_start: fromStart ? joinIso : startIso,
    };
  }

  /** O'tgan oyda ortiqcha to'langan summa shu oyga o'tadi */
  private async carryIn(tx: Tx, branchId: number, studentId: number, groupId: number, month: string, depth: number) {
    const none = { carry_in: 0, carry_from: null as string | null };
    const group = await this.loadGroup(tx, branchId, groupId);
    if (group.courses.billing_type !== "MONTHLY") return none;
    const [y, m] = month.split("-").map(Number);
    const prev = monthOf(new Date(Date.UTC(y, m - 2, 15)));
    if (prev < monthOf(group.start_date)) return none;
    // Oldingi oylarda umuman to'lov bo'lmasa — o'tadigan pul yo'q (tez chiqish)
    const earlier = await tx.payment.count({
      where: { cancelled_at: null, charge: { student_id: studentId, group_id: groupId, month: { lt: month } } },
    });
    if (!earlier) return none;
    const prevCharge = await tx.studentCharge.findUnique({
      where: { student_id_group_id_month: { student_id: studentId, group_id: groupId, month: prev } },
      include: { payments: true },
    });
    const price = prevCharge ? Number(prevCharge.price) : Number(group.courses.price);
    const discount = prevCharge
      ? Number(prevCharge.discount_amount)
      : (await this.discountFor(tx, studentId, groupId, prev, price)).discount_amount;
    const paid = prevCharge ? this.paidSum(prevCharge.payments) : 0;
    const pc = await this.creditFor(tx, branchId, studentId, groupId, prev, depth + 1);
    // O'tgan oyda: to'langan + undan oldingi oydan o'tgan − shu oy summasi
    const base = Math.max(0, price - discount - pc.excused_amount - pc.join_off);
    const over = paid + pc.carry_in - base;
    return over > 0 ? { carry_in: over, carry_from: prev } : none;
  }

  /** O'tgan oydagi sababli darslar puli */
  private async excusedCredit(tx: Tx, branchId: number, studentId: number, groupId: number, month: string) {
    const none = { credit_amount: 0, credit_from: null as string | null, credit_dates: [] as string[] };
    const group = await this.loadGroup(tx, branchId, groupId);
    if (group.courses.billing_type !== "MONTHLY") return none;

    const [y, m] = month.split("-").map(Number);
    const prev = monthOf(new Date(Date.UTC(y, m - 2, 15)));
    if (prev < monthOf(group.start_date)) return none;

    // O'tgan oyda talaba shu guruh a'zosi bo'lmagan bo'lsa (keyin qo'shilgan), undan pul qaytmaydi
    const memberships = await tx.studentGroup.findMany({
      where: { student_id: studentId, group_id: groupId },
      select: { created_at: true, billing_from: true },
    });
    const memberInPrev = memberships.some(
      (sg) => monthOf(sg.created_at) <= prev && (!sg.billing_from || sg.billing_from <= prev),
    );
    if (!memberInPrev) return none;

    const b = monthBounds(prev);
    const rows = await tx.attendance.findMany({
      where: {
        student_id: studentId, isPresent: false, excused: true,
        lesson: {
          group_id: groupId, status: "active",
          is_extra: false, // qo'shimcha (bepul) dars sababli bo'lsa ham pul qaytmaydi
          lesson_date: { gte: new Date(`${b.first}T00:00:00.000Z`), lte: new Date(`${b.last}T00:00:00.000Z`) },
        },
      },
      select: { lesson: { select: { lesson_date: true } } },
    });
    if (!rows.length) return none;

    const cancels = await tx.lessonCancel.findMany({
      where: { group_id: groupId, date: { gte: new Date(`${b.first}T00:00:00.000Z`), lte: new Date(`${b.last}T00:00:00.000Z`) } },
      select: { date: true },
    });
    // 1 dars narxi: o'tgan oydagi barcha dars kunlari (oyning 1-kunidan)
    const planned = plannedLessonCount(prev, group.week_day, b.first, new Set(cancels.map((c) => toIso(c.date))));
    if (planned <= 0) return none;

    const prevCharge = await tx.studentCharge.findUnique({
      where: { student_id_group_id_month: { student_id: studentId, group_id: groupId, month: prev } },
    });
    const prevPrice = prevCharge ? Number(prevCharge.price) : Number(group.courses.price);
    const prevDiscount = prevCharge
      ? Number(prevCharge.discount_amount)
      : (await this.discountFor(tx, studentId, groupId, prev, prevPrice)).discount_amount;

    const dates = rows.map((r) => toIso(r.lesson.lesson_date)).sort();
    const count = Math.min(dates.length, planned);
    return {
      credit_amount: Math.round(((prevPrice - prevDiscount) / planned) * count),
      credit_from: prev,
      credit_dates: dates,
    };
  }

  /** Yo'qlama saqlangandan keyin: shu kun oyining keyingi oyidagi sababli pulni yangilaydi */
  async refreshCreditsAfterLesson(tx: Tx, groupId: number, studentIds: number[], dateIso: string) {
    const branchId = currentBranchId();
    const [y, m] = dateIso.split("-").map(Number);
    const next = monthOf(new Date(Date.UTC(y, m, 15)));
    for (const sid of [...new Set(studentIds)]) await this.refreshCredit(tx, branchId, sid, groupId, next);
  }

  /** Talabaning shu guruhdagi barcha oylik hisoblarida sababli pulni yangilaydi (qo'shilgan sana o'zgarganda) */
  async refreshStudentCredits(tx: Tx, studentId: number, groupId: number) {
    const branchId = currentBranchId();
    const charges = await tx.studentCharge.findMany({
      where: { student_id: studentId, group_id: groupId },
      select: { month: true },
    });
    for (const c of charges) {
      if (isPkgKey(c.month)) continue;
      await this.refreshCredit(tx, branchId, studentId, groupId, c.month);
    }
  }

  /** Oy hisobi bor bo'lsa, undagi sababli darslar pulini qayta hisoblaydi */
  private async refreshCredit(tx: Tx, branchId: number, studentId: number, groupId: number, month: string) {
    const charge = await tx.studentCharge.findUnique({
      where: { student_id_group_id_month: { student_id: studentId, group_id: groupId, month } },
    });
    if (!charge) return;
    const c = await this.creditFor(tx, branchId, studentId, groupId, month);
    if (Number(charge.credit_amount) !== c.credit_amount) {
      await tx.studentCharge.update({ where: { id: charge.id }, data: { credit_amount: c.credit_amount } });
    }
  }

  /** Shu oy uchun chegirma (bitta o'quvchi+guruhga bir vaqtda bitta chegirma) */
  private async discountFor(tx: Tx, studentId: number, groupId: number, month: string, price: number) {
    const d = await tx.discount.findFirst({
      where: { student_id: studentId, group_id: groupId, ...activeDiscountWhere(month) },
    });
    return {
      discount_amount: d ? discountAmount(price, d.type, Number(d.value)) : 0,
      discount_affects_salary: d ? d.affects_salary : true,
      discount_teacher_amount: d && d.affects_salary && d.teacher_amount != null ? Number(d.teacher_amount) : null,
    };
  }

  /** Oy hisobini topadi, yo'q bo'lsa hozirgi narx va chegirma bilan yaratadi */
  private async ensureCharge(tx: Tx, branchId: number, studentId: number, groupId: number, month: string) {
    const key = { student_id_group_id_month: { student_id: studentId, group_id: groupId, month } };
    const existing = await tx.studentCharge.findUnique({ where: key });
    if (existing) {
      // Kalitda branch_id yo'q: begona filial hisobi ochilib qolmasin
      if (existing.branch_id !== branchId) throw new NotFoundException("Guruh topilmadi");
      return existing;
    }

    const group = await this.loadGroup(tx, branchId, groupId);
    if (group.courses.billing_type === "PACKAGE") {
      throw new BadRequestException("Bu paket kurs guruhi: hisob paketlar bo'yicha yuritiladi");
    }
    if (month < monthOf(group.start_date)) {
      throw new BadRequestException("Bu oyda guruh hali boshlanmagan");
    }
    const member = await tx.studentGroup.findFirst({
      where: { student_id: studentId, group_id: groupId, students: { branch_id: branchId } },
    });
    if (!member) throw new BadRequestException("O'quvchi bu guruhda emas");
    if (member.billing_from && month < member.billing_from) {
      throw new BadRequestException(
        `Talaba bu guruhga o'tkazilgan: hisob ${member.billing_from} oyidan boshlanadi (${month} eski guruhda)`,
      );
    }

    const price = Number(group.courses.price);
    const credit = await this.creditFor(tx, branchId, studentId, groupId, month);
    return tx.studentCharge.create({
      data: {
        branch_id: branchId, student_id: studentId, group_id: groupId, month, price,
        ...(await this.discountFor(tx, studentId, groupId, month, price)),
        credit_amount: credit.credit_amount,
      },
    });
  }

  private paidSum(payments: { amount: Prisma.Decimal; cancelled_at: Date | null }[]) {
    return payments.reduce((s, p) => (p.cancelled_at ? s : s + Number(p.amount)), 0);
  }

  /** Joriy foydalanuvchi filialning asosiy adminimi (SUPERADMIN ham ruxsatli) */
  async access(actor: Actor) {
    if (actor.role === Role.SUPERADMIN) return { success: true, data: { is_owner: true } };
    const u = await this.prisma.$raw().user.findUnique({
      where: { id: actor.id },
      select: { is_branch_owner: true },
    });
    return { success: true, data: { is_owner: u?.is_branch_owner === true } };
  }

  // ───────── To'lovlar ─────────

  /** Guruhning bir oylik to'lov holati: hali to'lamaganlar ham chiqadi */
  // ───────── Paket kurslar ─────────
  /**
   * Talabaning paketdan sarflangan darslari (sana bo'yicha tartiblangan).
   * Sarflanadi: keldi (✓) va sababsiz kelmadi (✗). Sarflanmaydi: sababli (S), yo'qlama yo'q, bekor qilingan kun.
   */
  private async packageLessons(tx: Tx, studentId: number, groupId: number) {
    const rows = await tx.attendance.findMany({
      where: {
        student_id: studentId,
        // Bepul qo'shimcha dars paketdan ayrilmaydi (ustozga ham haq yozilmaydi)
        lesson: { group_id: groupId, status: "active", is_extra: false },
        // Probniy dars paketdan ayrilmaydi
        OR: [{ isPresent: true, is_trial: false }, { isPresent: false, excused: false }],
      },
      select: { isPresent: true, lesson: { select: { id: true, lesson_date: true } } },
    });
    return rows
      .map((r) => ({ date: toIso(r.lesson.lesson_date), lessonId: r.lesson.id, present: r.isPresent }))
      .sort((a, b) => (a.date === b.date ? a.lessonId - b.lessonId : a.date < b.date ? -1 : 1));
  }

  /**
   * Nechta dars sarflangan va nechta paket boshlangan.
   * Paket birinchi haqiqiy darsdan (✓ keldi) boshlanadi: faqat probniy yoki kelmagan talabada qarz yo'q.
   */
  private async packageUsage(tx: Tx, studentId: number, groupId: number, perPackage: number | null) {
    const n = perPackage && perPackage > 0 ? perPackage : 1;
    const { own: lessons, carried, carry, carryChargeId } = await this.packageSplit(tx, studentId, groupId);
    return {
      lessons, used: lessons.length, perPackage: n, started: Math.ceil(lessons.length / n),
      carried, carry, carryChargeId,
    };
  }

  /**
   * Boshqa guruhdan o'tkazilgan talaba: yangi guruhdagi birinchi `carry_lessons` ta dars
   * eski guruhdagi paketga tegishli (carry_charge_id). Qolganlari shu guruh paketlariga.
   */
  private async packageSplit(tx: Tx, studentId: number, groupId: number) {
    let all = await this.packageLessons(tx, studentId, groupId);
    const member = await tx.studentGroup.findFirst({
      where: { student_id: studentId, group_id: groupId },
      select: { carry_lessons: true, carry_charge_id: true },
    });
    const carry = member?.carry_charge_id && member.carry_lessons ? member.carry_lessons : 0;
    // Paket birinchi haqiqiy darsdan (✓) boshlanadi: undan oldingi sababsiz ✗ (masalan, probniydan keyin
    // kelmagan) paketdan ayrilmaydi. Boshqa guruhdan o'tkazilgan talabaga tegmaydi (u eski paketni davom ettiradi)
    if (!carry) {
      const firstReal = all.findIndex((l) => l.present);
      all = firstReal === -1 ? [] : all.slice(firstReal);
    }
    return {
      carried: all.slice(0, carry),
      own: all.slice(carry),
      carry,
      carryChargeId: carry ? member!.carry_charge_id : null,
    };
  }

  /** n-paket hisobini topadi, yo'q bo'lsa kurs narxi va chegirma bilan yaratadi */
  private async ensurePackageCharge(tx: Tx, branchId: number, studentId: number, groupId: number, n: number) {
    const month = pkgKey(n);
    const key = { student_id_group_id_month: { student_id: studentId, group_id: groupId, month } };
    const existing = await tx.studentCharge.findUnique({ where: key });
    if (existing) {
      if (existing.branch_id !== branchId) throw new NotFoundException("Guruh topilmadi");
      return existing;
    }
    const group = await this.loadGroup(tx, branchId, groupId);
    const member = await tx.studentGroup.findFirst({
      where: { student_id: studentId, group_id: groupId, students: { branch_id: branchId } },
    });
    if (!member) throw new BadRequestException("O'quvchi bu guruhda emas");
    const price = Number(group.courses.price);
    return tx.studentCharge.create({
      data: {
        branch_id: branchId, student_id: studentId, group_id: groupId, month, price,
        ...(await this.discountFor(tx, studentId, groupId, month, price)),
      },
    });
  }

  /** Paket guruh: har bir talaba bo'yicha paketlar, sarflangan darslar, to'lov va qarz */
  async getPackages(groupId: number) {
    const branchId = currentBranchId();
    const db = this.prisma.$raw();
    const group = await this.loadGroup(db, branchId, groupId);
    if (group.courses.billing_type !== "PACKAGE") {
      throw new BadRequestException("Bu guruh oylik kursda: /finance/charges dan foydalaning");
    }
    const price = Number(group.courses.price);

    const charges = await db.studentCharge.findMany({
      where: { branch_id: branchId, group_id: groupId },
      include: { payments: { orderBy: { id: "asc" } }, student: { select: { id: true, full_name: true } } },
      orderBy: { month: "asc" },
    });
    const adminIds = [...new Set(charges.flatMap((c) => c.payments.map((p) => p.created_by)))];
    const admins = await db.user.findMany({
      where: { id: { in: adminIds } },
      select: { id: true, first_name: true, last_name: true },
    });
    const adminName = new Map(admins.map((a) => [a.id, `${a.first_name} ${a.last_name}`]));

    // Arxivdagilar ham olinadi: qarzi bo'lsa ko'rinadi (pastda filtrlanadi)
    const members = await db.studentGroup.findMany({
      where: { group_id: groupId, status: { in: ["active", "inactive"] }, students: { branch_id: branchId, status: "active" } },
      include: { students: { select: { id: true, full_name: true } } },
    });
    const students = new Map<number, { id: number; full_name: string }>();
    for (const m of members) students.set(m.student_id, m.students);
    for (const c of charges) students.set(c.student_id, c.student);
    const archived = await this.archivedIds(db, groupId);

    const data: any[] = [];
    for (const student of students.values()) {
      const usage = await this.packageUsage(db, student.id, groupId, group.courses.package_lessons);
      const own = charges.filter((c) => c.student_id === student.id);
      // Arxivdagi talaba: dars sarflamagan va to'lamagan bo'lsa (masalan, faqat probniy) ko'rsatilmaydi
      const isArchived = archived.has(student.id);
      if (isArchived && usage.used === 0 && own.every((c) => this.paidSum(c.payments) === 0)) continue;
      // Kamida 1-paket ko'rsatiladi (boshlanmagan bo'lsa ham: oldindan to'lov uchun)
      const maxNo = Math.max(1, usage.started, ...own.map((c) => Number(c.month.slice(1))));

      const packages: any[] = [];
      for (let n = 1; n <= maxNo; n++) {
        const c = own.find((x) => x.month === pkgKey(n));
        const pPrice = c ? Number(c.price) : price;
        const discount = c
          ? Number(c.discount_amount)
          : (await this.discountFor(db, student.id, groupId, pkgKey(n), pPrice)).discount_amount;
        const paid = c ? this.paidSum(c.payments) : 0;
        const due = Math.max(0, pPrice - discount);
        const from = (n - 1) * usage.perPackage;
        const inPkg = usage.lessons.slice(from, from + usage.perPackage);
        packages.push({
          no: n, key: pkgKey(n), started: n <= usage.started,
          price: pPrice, discount, due, paid,
          debt: n <= usage.started ? Math.max(0, due - paid) : 0,
          overpaid: Math.max(0, paid - due),
          used: inPkg.length,
          first_date: inPkg[0]?.date ?? null,
          last_date: inPkg.length ? inPkg[inPkg.length - 1].date : null,
          payments: c ? c.payments.map((p) => ({ ...p, created_by_name: adminName.get(p.created_by) ?? null })) : [],
        });
      }
      const currentNo = Math.max(1, usage.started);
      const current = packages[currentNo - 1];
      // O'tkazilgan talaba: eski paketdan olib o'tilgan darslar
      let carryInfo: any = null;
      if (usage.carry && usage.carryChargeId) {
        const cc = await db.studentCharge.findUnique({
          where: { id: usage.carryChargeId },
          select: { month: true, group: { select: { name: true } } },
        });
        carryInfo = {
          total: usage.carry, used: usage.carried.length,
          from_group: cc?.group.name ?? null, from_key: cc?.month ?? null,
        };
      }
      data.push({
        student,
        archived: isArchived,
        carry: carryInfo,
        per_package: usage.perPackage,
        used_total: usage.used,
        current_no: currentNo,
        current_started: usage.started > 0,
        current_used: current.used,
        current_left: usage.perPackage - current.used,
        debt: packages.reduce((s, p) => s + p.debt, 0),
        packages,
      });
    }
    data.sort((a, b) => a.student.full_name.localeCompare(b.student.full_name));
    const linked = await this.notify.linkedStudentIds(data.map((r) => r.student.id));
    return { success: true, data: data.map((r) => ({ ...r, tg_linked: linked.has(r.student.id) })) };
  }

  /**
   * Talabaning barcha guruhlari bo'yicha umumiy hisob (arxivdagilar ham).
   * Har bir oy/paket To'lovlar sahifasidagi hisob bilan bir xil (getCharges / getPackages).
   * forStudent = true: talabaning o'zi ko'radi (admin ismlari berilmaydi).
   */
  async getStudentBalance(studentId: number, forStudent = false) {
    const branchId = currentBranchId();
    const db = this.prisma.$raw();
    const student = await db.student.findFirst({
      where: { id: studentId, branch_id: branchId },
      select: { id: true, full_name: true },
    });
    if (!student) throw new NotFoundException("Talaba topilmadi");

    const [memberships, ownCharges] = await Promise.all([
      db.studentGroup.findMany({
        where: { student_id: studentId, groups: { branch_id: branchId } },
        select: { group_id: true, status: true, created_at: true, billing_from: true },
      }),
      db.studentCharge.findMany({
        where: { student_id: studentId, branch_id: branchId },
        select: { group_id: true, month: true },
      }),
    ]);
    const groupIds = [...new Set([...memberships.map((m) => m.group_id), ...ownCharges.map((c) => c.group_id)])];
    const groupsInfo = await db.group.findMany({
      where: { id: { in: groupIds }, branch_id: branchId },
      select: {
        id: true, name: true, start_date: true,
        courses: { select: { name: true, billing_type: true } },
      },
      orderBy: { name: "asc" },
    });
    const thisMonth = monthOf(new Date());

    const groups: any[] = [];
    for (const g of groupsInfo) {
      const member = memberships.find((m) => m.group_id === g.id);
      const base = {
        group: { id: g.id, name: g.name, course: g.courses.name },
        billing_type: g.courses.billing_type,
        archived: member?.status !== "active",
      };

      if (g.courses.billing_type === "PACKAGE") {
        const row = (await this.getPackages(g.id)).data.find((r) => r.student.id === studentId);
        if (!row) continue;
        const packages = row.packages
          .filter((p: any) => p.started || p.paid > 0)
          .map((p: any) => ({
            key: p.key, no: p.no, started: p.started, used: p.used, per_package: row.per_package,
            price: p.price, discount: p.discount, due: p.started ? p.due : 0,
            // Boshlanmagan paketga to'lov = oldindan to'lov (qarzdan tashqari, ortiqcha sifatida)
            paid: p.paid, debt: p.debt, overpaid: p.started ? p.overpaid : p.paid,
          }));
        if (!packages.length) continue;
        groups.push({ ...base, packages, months: [] });
        continue;
      }

      // Oylik: guruh boshlangan (yoki talaba qo'shilgan) oydan shu oygacha + hisobi bor oylar
      const months = new Set(ownCharges.filter((c) => c.group_id === g.id && !isPkgKey(c.month)).map((c) => c.month));
      let m = monthOf(g.start_date);
      if (member && monthOf(member.created_at) > m) m = monthOf(member.created_at);
      if (member?.billing_from && member.billing_from > m) m = member.billing_from;
      for (let guard = 0; m <= thisMonth && guard < 120; guard++) {
        months.add(m);
        const [y, mm] = m.split("-").map(Number);
        m = monthOf(new Date(Date.UTC(y, mm, 15)));
      }
      const rows: any[] = [];
      for (const month of [...months].sort()) {
        const r = (await this.getCharges(g.id, month)).data.find((x) => x.student.id === studentId);
        if (!r) continue;
        if (month > thisMonth) {
          // Kelgusi oy: faqat oldindan to'lov bo'lsa ko'rsatiladi (qarz emas, oldindan to'langan)
          if (r.paid <= 0) continue;
          rows.push({
            month, started: false, price: r.price, discount: r.discount, credit: r.credit,
            join_off: r.join_off, carry_in: r.carry_in,
            due: 0, paid: r.paid, debt: 0, overpaid: r.paid,
          });
          continue;
        }
        rows.push({
          month, price: r.price, discount: r.discount, credit: r.credit,
          join_off: r.join_off, join_left: r.join_left, join_planned: r.join_planned, join_pending: r.join_pending,
          join_from_start: r.join_from_start, group_start: r.group_start,
          carry_in: r.carry_in, carried_next: r.carried_next,
          // Joriy oydan keyingi oyga o'tadigan pul ham "oldindan to'langan" hisobiga kiradi
          due: r.due, paid: r.paid, debt: r.debt, overpaid: r.overpaid + (month === thisMonth ? r.carried_next : 0),
        });
      }
      if (!rows.length) continue;
      groups.push({ ...base, months: rows, packages: [] });
    }

    const items = groups.flatMap((g) => [...g.months, ...g.packages]);
    const sum = (k: string) => items.reduce((s, i) => s + (i[k] ?? 0), 0);

    const payments = await db.payment.findMany({
      where: { branch_id: branchId, charge: { student_id: studentId } },
      include: { charge: { select: { month: true, group: { select: { name: true } } } } },
      orderBy: [{ paid_at: "desc" }, { id: "desc" }],
    });
    const adminIds = forStudent ? [] : [...new Set(payments.map((p) => p.created_by))];
    const admins = adminIds.length
      ? await db.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, first_name: true, last_name: true } })
      : [];
    const adminName = new Map(admins.map((a) => [a.id, `${a.first_name} ${a.last_name}`]));

    return {
      success: true,
      data: {
        student,
        totals: { due: sum("due"), paid: sum("paid"), debt: sum("debt"), overpaid: sum("overpaid") },
        groups,
        payments: payments.map((p) => ({
          id: p.id,
          paid_at: toIso(p.paid_at),
          amount: Number(p.amount),
          method: p.method,
          group: p.charge.group.name,
          key: p.charge.month,
          cancelled: !!p.cancelled_at,
          ...(forStudent ? {} : { note: p.note, created_by_name: adminName.get(p.created_by) ?? null }),
        })),
      },
    };
  }

  // ───────── Talabani boshqa guruhga o'tkazish ─────────

  /**
   * O'tkazish rejasi (o'zgartirmaydi). Oylik kurslar:
   * joriy oy eski guruhda qoladi, yangi guruhda hisob keyingi oydan;
   * kelgusi oylarga oldindan to'langan pul yangi guruhning o'sha oylariga ko'chadi.
   */
  async transferPreview(studentId: number, fromGroupId: number, toGroupId: number) {
    const branchId = currentBranchId();
    const plan = await this.buildTransferPlan(this.prisma.$raw(), branchId, studentId, fromGroupId, toGroupId);
    return { success: true, data: plan };
  }

  private async buildTransferPlan(tx: Tx, branchId: number, studentId: number, fromGroupId: number, toGroupId: number) {
    if (fromGroupId === toGroupId) throw new BadRequestException("Talaba allaqachon shu guruhda");
    const from = await this.loadGroup(tx, branchId, fromGroupId);
    const to = await this.loadGroup(tx, branchId, toGroupId);
    if (from.courses.billing_type !== to.courses.billing_type) {
      throw new BadRequestException("Faqat bir xil turdagi kurslar o'rtasida o'tkazish mumkin (oylik → oylik, paket → paket)");
    }
    const fromMember = await tx.studentGroup.findFirst({
      where: { group_id: fromGroupId, student_id: studentId, status: "active", students: { branch_id: branchId } },
      include: { students: { select: { full_name: true } } },
    });
    if (!fromMember) throw new NotFoundException("Talaba eski guruhda faol emas");
    const toMember = await tx.studentGroup.findFirst({ where: { group_id: toGroupId, student_id: studentId } });
    if (toMember?.status === "active") throw new ConflictException("Talaba yangi guruhda allaqachon bor");

    if (from.courses.billing_type === "PACKAGE") {
      return this.buildPackageTransferPlan(tx, branchId, studentId, from, to, fromMember, toMember);
    }

    const thisMonth = currentMonth();
    let billingFrom = nextMonthOf(thisMonth);
    if (monthOf(to.start_date) > billingFrom) billingFrom = monthOf(to.start_date);

    // Kelgusi oylarga oldindan to'lovlar
    const futureCharges = await tx.studentCharge.findMany({
      where: { student_id: studentId, group_id: fromGroupId, month: { gt: thisMonth } },
      include: { payments: { where: { cancelled_at: null }, orderBy: { id: "asc" } } },
      orderBy: { month: "asc" },
    });
    const price = Number(to.courses.price);
    const moves: { month: string; target: string; amount: number; payments: number[] }[] = [];
    const problems: string[] = [];
    for (const c of futureCharges) {
      const amount = this.paidSum(c.payments);
      if (amount <= 0) continue;
      moves.push({ month: c.month, target: c.month, amount, payments: c.payments.map((p) => p.id) });
      if (c.month < billingFrom) {
        problems.push(`${c.month} uchun to'lov bor, lekin yangi guruh ${billingFrom} dan boshlanadi`);
        continue;
      }
      // Yangi guruhda shu oy narxi (chegirma bilan) va oldin to'langani
      const existing = await tx.studentCharge.findUnique({
        where: { student_id_group_id_month: { student_id: studentId, group_id: toGroupId, month: c.month } },
        include: { payments: { where: { cancelled_at: null } } },
      });
      const p = existing ? Number(existing.price) : price;
      const disc = existing
        ? Number(existing.discount_amount)
        : (await this.discountFor(tx, studentId, toGroupId, c.month, p)).discount_amount;
      const left = Math.max(0, p - disc - (existing ? Number(existing.credit_amount) : 0) - (existing ? this.paidSum(existing.payments) : 0));
      if (amount > left) {
        problems.push(`${c.month}: yangi guruhda to'lanishi kerak ${left}, ko'chiriladigan to'lov ${amount} (ortiqcha)`);
      }
    }

    return {
      student: { id: studentId, full_name: fromMember.students.full_name },
      from: { id: from.id, name: from.name },
      to: { id: to.id, name: to.name },
      billing_type: from.courses.billing_type,
      stays_month: thisMonth,
      billing_from: billingFrom,
      moves: moves.map(({ month, amount }) => ({ month, amount })),
      problems,
      package: null as null | { current_no: number; used: number; per: number; carry: number },
      _moves: moves,
      _toMemberId: toMember?.id ?? null,
      _fromMemberId: fromMember.id,
      _carryNo: 0,
    };
  }

  /**
   * Paket kurslar: joriy paketdan qolgan darslar yangi guruhda davom etadi (carry),
   * joriy paket to'lovi va qarzi eski guruhda qoladi.
   * Hali boshlanmagan paketlarga oldindan to'lov yangi guruh paketlariga ko'chadi (P(k+1) -> P1).
   */
  private async buildPackageTransferPlan(
    tx: Tx, branchId: number, studentId: number,
    from: Awaited<ReturnType<FinanceService["loadGroup"]>>,
    to: Awaited<ReturnType<FinanceService["loadGroup"]>>,
    fromMember: { id: number; students: { full_name: string } },
    toMember: { id: number } | null,
  ) {
    const usage = await this.packageUsage(tx, studentId, from.id, from.courses.package_lessons);
    const n = usage.perPackage;
    const k = usage.started; // joriy paket raqami (0 = hali boshlanmagan)
    const usedInCurrent = k > 0 ? usage.used - (k - 1) * n : 0;
    const carry = k > 0 ? n - usedInCurrent : 0;

    const oldCharges = await tx.studentCharge.findMany({
      where: { student_id: studentId, group_id: from.id, month: { startsWith: "P" } },
      include: { payments: { where: { cancelled_at: null }, orderBy: { id: "asc" } } },
      orderBy: { month: "asc" },
    });
    const price = Number(to.courses.price);
    const moves: { month: string; target: string; amount: number; payments: number[] }[] = [];
    const problems: string[] = [];
    for (const c of oldCharges) {
      const no = Number(c.month.slice(1));
      const amount = this.paidSum(c.payments);
      if (no <= k || amount <= 0) continue;
      const target = pkgKey(no - k);
      moves.push({ month: c.month, target, amount, payments: c.payments.map((p) => p.id) });
      const existing = await tx.studentCharge.findUnique({
        where: { student_id_group_id_month: { student_id: studentId, group_id: to.id, month: target } },
        include: { payments: { where: { cancelled_at: null } } },
      });
      const p = existing ? Number(existing.price) : price;
      const disc = existing
        ? Number(existing.discount_amount)
        : (await this.discountFor(tx, studentId, to.id, target, p)).discount_amount;
      const left = Math.max(0, p - disc - (existing ? this.paidSum(existing.payments) : 0));
      if (amount > left) {
        problems.push(`${no}-paket to'lovi ${amount}, yangi guruhda ${no - k}-paket uchun to'lanishi kerak ${left} (ortiqcha)`);
      }
    }

    return {
      student: { id: studentId, full_name: fromMember.students.full_name },
      from: { id: from.id, name: from.name },
      to: { id: to.id, name: to.name },
      billing_type: from.courses.billing_type,
      stays_month: null as string | null,
      billing_from: null as string | null,
      moves: moves.map(({ month, target, amount }) => ({ month, target, amount })),
      problems,
      package: { current_no: k, used: usedInCurrent, per: n, carry },
      _moves: moves,
      _toMemberId: toMember?.id ?? null,
      _fromMemberId: fromMember.id,
      _carryNo: carry > 0 ? k : 0,
    };
  }

  /** O'tkazish: bitta tranzaksiyada (arxiv, yangi a'zolik, to'lovlarni ko'chirish, audit) */
  async transferStudent(studentId: number, fromGroupId: number, toGroupId: number, actor: Actor) {
    const branchId = currentBranchId();
    return this.transaction(branchId, async (tx) => {
      const plan = await this.buildTransferPlan(tx, branchId, studentId, fromGroupId, toGroupId);
      if (plan.problems.length) throw new BadRequestException(plan.problems.join("; "));
      const now = new Date();

      const fromBefore = await tx.studentGroup.findUnique({ where: { id: plan._fromMemberId } });
      const fromAfter = await tx.studentGroup.update({
        where: { id: plan._fromMemberId },
        data: { status: "inactive", left_at: now, left_reason: `Boshqa guruhga o'tdi: ${plan.to.name}`, update_at: now },
      });
      // Paket: joriy paketdan qolgan darslar yangi guruhda davom etadi (eski paket hisobiga bog'lanadi)
      const carryCharge = plan._carryNo
        ? await this.ensurePackageCharge(tx, branchId, studentId, fromGroupId, plan._carryNo)
        : null;
      const toData = {
        status: "active" as const, left_at: null, left_reason: null, update_at: now,
        created_at: now, billing_from: plan.billing_from,
        carry_lessons: carryCharge ? plan.package!.carry : null,
        carry_charge_id: carryCharge?.id ?? null,
      };
      const toMember = plan._toMemberId
        ? await tx.studentGroup.update({ where: { id: plan._toMemberId }, data: toData })
        : await tx.studentGroup.create({ data: { ...toData, student_id: studentId, group_id: toGroupId } });

      // Oldindan to'lovlar: eski to'lov bekor qilinadi, yangi guruhda shu summa bilan yoziladi
      const moved: { month: string; amount: number }[] = [];
      for (const mv of plan._moves) {
        const target = plan.billing_type === "PACKAGE"
          ? await this.ensurePackageCharge(tx, branchId, studentId, toGroupId, Number(mv.target.slice(1)))
          : await this.ensureCharge(tx, branchId, studentId, toGroupId, mv.month);
        for (const pid of mv.payments) {
          const old = await tx.payment.findUnique({ where: { id: pid } });
          if (!old || old.cancelled_at) continue;
          const cancelled = await tx.payment.update({
            where: { id: pid },
            data: { cancelled_at: now, cancelled_by: actor.id, cancel_reason: `Boshqa guruhga ko'chirildi: ${plan.to.name}` },
          });
          await this.audit(tx, branchId, actor, "payment.transfer_out", "Payment", pid, old, cancelled);
          const created = await tx.payment.create({
            data: {
              branch_id: branchId, charge_id: target.id, amount: old.amount, method: old.method,
              paid_at: old.paid_at, created_by: actor.id,
              note: `"${plan.from.name}" guruhidan ko'chirildi${old.note ? ` — ${old.note}` : ""}`,
            },
          });
          await this.audit(tx, branchId, actor, "payment.transfer_in", "Payment", created.id, null, created);
        }
        moved.push({ month: mv.target, amount: mv.amount });
      }

      await this.audit(tx, branchId, actor, "student.transfer", "StudentGroup", toMember.id, fromBefore, {
        from: fromAfter, to: toMember, moved,
      });
      return {
        success: true,
        message: `${plan.student.full_name} "${plan.to.name}" guruhiga o'tkazildi`,
        data: { billing_from: plan.billing_from, moved },
      };
    });
  }

  async getCharges(groupId: number, month: string) {
    const branchId = currentBranchId();
    const db = this.prisma.$raw();
    const group = await this.loadGroup(db, branchId, groupId);
    if (group.courses.billing_type === "PACKAGE") {
      throw new BadRequestException("Bu paket kurs guruhi: /finance/packages dan foydalaning");
    }
    const price = Number(group.courses.price);

    const charges = await db.studentCharge.findMany({
      where: { branch_id: branchId, group_id: groupId, month },
      include: { payments: { orderBy: { id: "asc" } }, student: { select: { id: true, full_name: true } } },
    });

    const adminIds = [...new Set(charges.flatMap((c) => c.payments.map((p) => p.created_by)))];
    const admins = await db.user.findMany({
      where: { id: { in: adminIds } },
      select: { id: true, first_name: true, last_name: true },
    });
    const adminName = new Map(admins.map((a) => [a.id, `${a.first_name} ${a.last_name}`]));

    type Row = {
      student: { id: number; full_name: string };
      price: number; discount: number;
      credit: number; credit_from: string | null; credit_dates: string[];
      join_off: number; join_left: number; join_planned: number; join_date: string | null; join_pending: boolean;
      join_from_start: boolean; group_start: string | null;
      carry_in: number; carry_from: string | null;
      paid: number; payments: unknown[];
    };
    const rows: Row[] = [];
    for (const c of charges) {
      const cr = await this.creditFor(db, branchId, c.student_id, groupId, month);
      // Saqlangan sababli pul eskirgan bo'lsa (yo'qlama yoki qo'shilgan sana o'zgargan), to'g'rilab qo'yamiz
      if (Number(c.credit_amount) !== cr.credit_amount) {
        await db.studentCharge.update({ where: { id: c.id }, data: { credit_amount: cr.credit_amount } });
      }
      rows.push({
        student: c.student,
        price: Number(c.price),
        discount: Number(c.discount_amount),
        credit: cr.excused_amount,
        credit_from: cr.credit_from,
        credit_dates: cr.credit_dates,
        join_off: cr.join_off, join_left: cr.join_left, join_planned: cr.join_planned, join_date: cr.join_date,
        join_pending: cr.join_pending,
        join_from_start: cr.join_from_start, group_start: cr.group_start,
        carry_in: cr.carry_in, carry_from: cr.carry_from,
        paid: this.paidSum(c.payments),
        payments: c.payments.map((p) => ({ ...p, created_by_name: adminName.get(p.created_by) ?? null })),
      });
    }

    if (month >= monthOf(group.start_date)) {
      // Arxivdagilar ham olinadi: shu oyda darsga kelgan bo'lsa ko'rinadi (pastda filtrlanadi)
      const members = await db.studentGroup.findMany({
        where: {
          group_id: groupId, status: { in: ["active", "inactive"] },
          students: { branch_id: branchId, status: "active" },
          student_id: { notIn: charges.map((c) => c.student_id) },
        },
        include: { students: { select: { id: true, full_name: true } } },
      });
      for (const m of members) {
        if (monthOf(m.created_at) > month) continue;
        // O'tkazilgan talaba: hisob billing_from oyidan (o'tkazilgan oy eski guruhda)
        if (m.billing_from && m.billing_from > month) continue;
        const d = await this.discountFor(db, m.student_id, groupId, month, price);
        const cr = await this.creditFor(db, branchId, m.student_id, groupId, month);
        rows.push({
          student: m.students, price, discount: d.discount_amount,
          credit: cr.excused_amount, credit_from: cr.credit_from, credit_dates: cr.credit_dates,
          join_off: cr.join_off, join_left: cr.join_left, join_planned: cr.join_planned, join_date: cr.join_date,
        join_pending: cr.join_pending,
        join_from_start: cr.join_from_start, group_start: cr.group_start,
          carry_in: cr.carry_in, carry_from: cr.carry_from,
          paid: 0, payments: [],
        });
      }
    }

    // Arxivdagi talaba shu oyda darsga kelmagan va to'lamagan bo'lsa (masalan, faqat probniy) ko'rsatilmaydi
    const archived = await this.archivedIds(db, groupId);
    const attended = await this.attendedCounts(
      db,
      rows.filter((r) => archived.has(r.student.id)).map((r) => ({ student_id: r.student.id, group_id: groupId, month })),
    );
    const linked = await this.notify.linkedStudentIds(rows.map((r) => r.student.id));
    return {
      success: true,
      data: rows
        .filter((r) => !archived.has(r.student.id) || r.paid > 0 || (attended.get(`${r.student.id}:${groupId}:${month}`) ?? 0) > 0)
        .map((r) => {
          const base = Math.max(0, r.price - r.discount - r.credit - r.join_off);
          const due = Math.max(0, base - r.carry_in);
          // Ortib qolgan pul (o'tgan oydan o'tgani bilan birga)
          const surplus = Math.max(0, r.paid + r.carry_in - base);
          const isArchived = archived.has(r.student.id);
          // O'quvchi guruhda qolsa — keyingi oyga o'tadi; aks holda shu oyda "ortiqcha" bo'lib qoladi
          const carries = surplus > 0 && !isArchived;
          return {
            ...r, archived: isArchived, tg_linked: linked.has(r.student.id),
            due, debt: Math.max(0, due - r.paid),
            overpaid: carries ? 0 : surplus,
            carried_next: carries ? surplus : 0,
            carries_next: carries,
          };
        })
        .sort((a, b) => a.student.full_name.localeCompare(b.student.full_name)),
    };
  }

  async createPayment(dto: CreatePaymentDto, actor: Actor) {
    const branchId = currentBranchId();
    const paidAt = dto.paid_at ?? tashkentDateKey(new Date());
    if (paidAt > tashkentDateKey(new Date())) {
      throw new BadRequestException("To'lov sanasi kelajakda bo'lishi mumkin emas");
    }

    const result = await this.transaction(branchId, async (tx) => {
      const group = await this.loadGroup(tx, branchId, dto.group_id);
      let charge;
      if (group.courses.billing_type === "PACKAGE") {
        if (!isPkgKey(dto.month)) throw new BadRequestException("Paket kurs: to'lov paketga kiritiladi (P0001, P0002 ...)");
        const n = Number(dto.month.slice(1));
        const { started } = await this.packageUsage(tx, dto.student_id, dto.group_id, group.courses.package_lessons);
        if (n < 1 || n > started + 1) {
          throw new BadRequestException(`To'lovni ${started + 1}-paketgacha kiritish mumkin`);
        }
        charge = await this.ensurePackageCharge(tx, branchId, dto.student_id, dto.group_id, n);
      } else {
        if (isPkgKey(dto.month)) throw new BadRequestException("Oylik kurs: oy YYYY-MM formatida bo'lishi kerak");
        charge = await this.ensureCharge(tx, branchId, dto.student_id, dto.group_id, dto.month);
        // Saqlangan ayirma eskirgan bo'lishi mumkin (o'tgan oy to'lovi, qo'shilgan sana o'zgargan)
        const cr = await this.creditFor(tx, branchId, dto.student_id, dto.group_id, dto.month);
        if (Number(charge.credit_amount) !== cr.credit_amount) {
          charge = await tx.studentCharge.update({ where: { id: charge.id }, data: { credit_amount: cr.credit_amount } });
        }
      }
      const payments = await tx.payment.findMany({ where: { charge_id: charge.id } });
      const due = Math.max(0, Number(charge.price) - Number(charge.discount_amount) - Number(charge.credit_amount));
      const debt = due - this.paidSum(payments);
      if (dto.amount > debt) {
        throw new BadRequestException(`Summa qarzdan katta. Qolgan qarz: ${Math.max(0, debt)}`);
      }

      const payment = await tx.payment.create({
        data: {
          branch_id: branchId, charge_id: charge.id, amount: dto.amount, method: dto.method,
          paid_at: new Date(`${paidAt}T00:00:00.000Z`), note: dto.note, created_by: actor.id,
        },
      });
      await this.audit(tx, branchId, actor, "payment.create", "Payment", payment.id, null, payment);
      return {
        response: { success: true, message: "To'lov saqlandi", data: payment },
        info: {
          paymentId: payment.id, studentId: dto.student_id, group: group.name, course: group.courses.name,
          key: charge.month, amount: dto.amount, left: Math.max(0, debt - dto.amount),
        },
      };
    });

    // Ota-onaga xabar: javobni kutib turmaydi (Telegram sekin bo'lsa ham to'lov darhol saqlanadi)
    void this.paymentNotice(result.info).catch(() => undefined);
    return result.response;
  }

  /** To'lov qabul qilindi: talaba va ota-onasiga (botga ulanganlarga) xabar */
  private async paymentNotice(i: {
    paymentId: number; studentId: number; group: string; course: string; key: string; amount: number; left: number;
  }) {
    const student = await this.prisma.$raw().student.findUnique({
      where: { id: i.studentId }, select: { full_name: true },
    });
    if (!student) return;
    await this.notify.sendToStudent(i.studentId, "PAYMENT", String(i.paymentId), (greet) =>
      [
        `${greet} 😊`,
        "",
        `<b>${tgEscape(student.full_name)}</b> uchun to'lov qabul qilindi:`,
        `• Kurs: ${tgEscape(i.course)} ("${tgEscape(i.group)}" guruhi)`,
        `• Davr: ${periodLabel(i.key)}`,
        `• Summa: <b>${money(i.amount)}</b>`,
        i.left > 0 ? `• Shu davr bo'yicha qolgan: ${money(i.left)}` : "✅ Shu davr uchun to'lov to'liq.",
        "",
        "Ishonchingiz uchun rahmat! 🌸",
      ].join("\n"),
      true,
    );
  }

  // ───────── Avtomatik eslatmalar (har kuni 10:00, ReminderScheduler) ─────────

  /**
   * date (Toshkent sanasi) bo'yicha kimga eslatma ketishi kerak:
   *  - oylik: oyning oxirgi darsi kuni -> keyingi oy to'lovi (MONTH_BEFORE);
   *  - oylik: oyning birinchi darsi kuni, shu oy to'lanmagan bo'lsa (MONTH_DUE);
   *  - paket: joriy paketdan 1 dars qolganda, keyingi paket to'lanmagan bo'lsa (PACKAGE_LAST).
   * Har bir (kind, key) bitta chatga faqat bir marta yuboriladi (TgNotification).
   * branchIds berilmasa: hamma faol filiallar. dryRun: yubormaydi, faqat ro'yxat.
   */
  async runReminders(date: string, dryRun = false, branchIds?: number[]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException("Sana YYYY-MM-DD formatida bo'lishi kerak");
    const db = this.prisma.$raw();
    const ids = branchIds ?? (await db.branch.findMany({ where: { status: "active" }, select: { id: true } })).map((b) => b.id);
    const items: any[] = [];
    for (const branchId of ids) {
      const found = await tenantStorage.run({ tenant: { mode: "branch", branchId } }, () =>
        this.branchReminders(branchId, date),
      );
      items.push(...found);
    }
    let sent = 0;
    if (!dryRun) {
      for (const it of items) {
        const res = await this.notify.sendToStudent(it.student_id, it.kind, it.key, (greet) => this.reminderText(greet, it), true);
        it.sent = res.sent;
        it.skipped = res.skipped;
        sent += res.sent;
      }
    }
    return {
      success: true,
      data: { date, dry_run: dryRun, count: items.length, sent, items },
    };
  }

  private reminderText(greet: string, it: any) {
    const who = `<b>${tgEscape(it.student)}</b>`;
    const where = `"${tgEscape(it.group)}" (${tgEscape(it.course)})`;
    const end = "Iltimos, qulay vaqtda to'lab qo'ysangiz. Rahmat! 🌸";
    if (it.kind === "MONTH_BEFORE") {
      return [
        `${greet} 😊`, "",
        `${who} uchun ${where} guruhida <b>${periodLabel(it.period)}</b> oyi to'lov vaqti yaqinlashdi.`,
        `To'lov summasi: <b>${money(it.amount)}</b>`, "", end,
      ].join("\n");
    }
    if (it.kind === "MONTH_DUE") {
      return [
        greet, "",
        `${who} uchun ${where} guruhida <b>${periodLabel(it.period)}</b> oyi darslari boshlandi.`,
        `Shu oy uchun to'lanishi kerak: <b>${money(it.amount)}</b>`, "",
        "Iltimos, imkon qadar tezroq to'lab qo'ysangiz. Rahmat! 🌸",
      ].join("\n");
    }
    return [
      `${greet} 😊`, "",
      `${who}ning ${where} guruhidagi joriy paketidan <b>1 ta dars</b> qoldi.`,
      `Keyingi ${periodLabel(it.period)} to'lovi: <b>${money(it.amount)}</b>`, "",
      "Darslar uzilmasligi uchun qulay vaqtda to'lab qo'ysangiz. Rahmat! 🌸",
    ].join("\n");
  }

  /** Bitta filial: eslatma kerak bo'lgan talabalar (faqat botga ulanganlar) */
  private async branchReminders(branchId: number, date: string) {
    const db = this.prisma.$raw();
    const contacts = await db.tgContact.findMany({ where: { branch_id: branchId }, select: { student_id: true } });
    const linked = new Set(contacts.map((c) => c.student_id));
    const items: any[] = [];
    if (!linked.size) return items;

    const groups = await db.group.findMany({
      where: { branch_id: branchId, status: "active" },
      include: { courses: { select: { name: true, billing_type: true, price: true } } },
      orderBy: { id: "asc" },
    });
    const month = date.slice(0, 7);
    for (const g of groups) {
      const base = { group_id: g.id, group: g.name, course: g.courses.name };

      if (g.courses.billing_type === "PACKAGE") {
        const rows = (await this.getPackages(g.id)).data;
        for (const r of rows) {
          if (r.archived || !linked.has(r.student.id)) continue;
          let left: number;
          let nextNo: number;
          if (r.carry && r.carry.used < r.carry.total) {
            left = r.carry.total - r.carry.used;
            nextNo = 1;
          } else if (r.current_started) {
            left = r.current_left;
            nextNo = r.current_no + 1;
          } else continue;
          if (left !== 1) continue;
          const key = pkgKey(nextNo);
          const next = r.packages.find((p: any) => p.no === nextNo);
          let amount: number;
          if (next) amount = Math.max(0, next.due - next.paid);
          else {
            const price = Number(g.courses.price);
            amount = Math.max(0, price - (await this.discountFor(db, r.student.id, g.id, key, price)).discount_amount);
          }
          if (amount <= 0) continue;
          items.push({
            ...base, kind: "PACKAGE_LAST", key: `${g.id}:${key}`, period: key,
            student_id: r.student.id, student: r.student.full_name, amount,
          });
        }
        continue;
      }

      // Oylik: shu oydagi dars kunlari (boshlanishdan oldingi va bekor qilingan kunlarsiz)
      const b = monthBounds(month);
      const cancels = await db.lessonCancel.findMany({
        where: { group_id: g.id, date: { gte: new Date(`${b.first}T00:00:00.000Z`), lte: new Date(`${b.last}T00:00:00.000Z`) } },
        select: { date: true },
      });
      const cancelled = new Set(cancels.map((c) => toIso(c.date)));
      const start = toIso(g.start_date);
      const days: string[] = [];
      for (let d = 1; d <= b.days; d++) {
        const iso = `${month}-${String(d).padStart(2, "0")}`;
        const wd = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"][
          new Date(`${iso}T00:00:00.000Z`).getUTCDay()
        ];
        if (g.week_day.includes(wd) && iso >= start && !cancelled.has(iso)) days.push(iso);
      }
      if (!days.length) continue;

      const checks: { kind: string; period: string }[] = [];
      if (date === days[0]) checks.push({ kind: "MONTH_DUE", period: month });
      if (date === days[days.length - 1]) checks.push({ kind: "MONTH_BEFORE", period: nextMonthOf(month) });
      for (const c of checks) {
        const rows = (await this.getCharges(g.id, c.period)).data;
        for (const r of rows) {
          if (r.archived || !linked.has(r.student.id) || !(r.debt > 0)) continue;
          items.push({
            ...base, kind: c.kind, key: `${g.id}:${c.period}`, period: c.period,
            student_id: r.student.id, student: r.student.full_name, amount: r.debt,
          });
        }
      }
    }
    return items;
  }

  /**
   * Admin "Eslatma yuborish" tugmasi: joriy qarzlar ro'yxati bilan xushmuomala xabar.
   * Faqat boshlangan oy/paketlar qarzi (kelgusi oy va boshlanmagan paket qarz emas).
   */
  async remindStudent(studentId: number) {
    const balance = await this.getStudentBalance(studentId);
    const lines: string[] = [];
    let total = 0;
    for (const g of balance.data.groups) {
      for (const r of [...g.months, ...g.packages]) {
        if (!(r.debt > 0)) continue;
        total += r.debt;
        lines.push(`• "${tgEscape(g.group.name)}" (${tgEscape(g.group.course)}) — ${periodLabel(r.month ?? r.key)}: ${money(r.debt)}`);
      }
    }
    if (total <= 0) throw new BadRequestException("Bu talabada qarzdorlik yo'q");
    const name = balance.data.student.full_name;
    const res = await this.notify.sendToStudent(studentId, "MANUAL", new Date().toISOString(), (greet) =>
      [
        greet,
        "",
        `<b>${tgEscape(name)}</b> bo'yicha to'lovni eslatib o'tmoqchimiz:`,
        ...lines,
        lines.length > 1 ? `Jami: <b>${money(total)}</b>` : "",
        "",
        "Iltimos, qulay vaqtda to'lab qo'ysangiz. Rahmat! 🌸",
      ].filter((l, idx, arr) => !(l === "" && arr[idx - 1] === "")).join("\n"),
    );
    if (!res.contacts) throw new BadRequestException("Talaba yoki ota-onasi Telegram botga ulanmagan");
    if (!res.sent) throw new BadRequestException("Xabar yuborilmadi (Telegram xatosi). Keyinroq urinib ko'ring");
    return {
      success: true,
      message: `Eslatma yuborildi: ${res.sent} ta`,
      data: { ...res, total },
    };
  }

  async cancelPayment(id: number, reason: string, actor: Actor) {
    const branchId = currentBranchId();
    return this.transaction(branchId, async (tx) => {
      const payment = await tx.payment.findFirst({ where: { id, branch_id: branchId } });
      if (!payment) throw new NotFoundException("To'lov topilmadi");
      if (payment.cancelled_at) throw new ConflictException("To'lov allaqachon bekor qilingan");

      const updated = await tx.payment.update({
        where: { id },
        data: { cancelled_at: new Date(), cancelled_by: actor.id, cancel_reason: reason },
      });
      await this.audit(tx, branchId, actor, "payment.cancel", "Payment", id, payment, updated);
      return { success: true, message: "To'lov bekor qilindi", data: updated };
    });
  }

  // ───────── Chegirmalar ─────────

  async getDiscounts(groupId?: number) {
    const branchId = currentBranchId();
    const data = await this.prisma.$raw().discount.findMany({
      where: { branch_id: branchId, group_id: groupId },
      include: { student: { select: { id: true, full_name: true } } },
      orderBy: { id: "desc" },
    });
    return { success: true, data };
  }

  /** Oylik tasdiqlanmagan hisoblarda chegirmani qayta yozadi. Narx o'zgarmaydi. */
  private async resyncCharges(tx: Tx, studentId: number, groupId: number, fromMonth: string) {
    const charges = await tx.studentCharge.findMany({
      where: { student_id: studentId, group_id: groupId, month: { gte: fromMonth }, payrollItems: { none: {} } },
      include: { payments: true },
    });
    for (const c of charges) {
      const d = await this.discountFor(tx, studentId, groupId, c.month, Number(c.price));
      if (this.paidSum(c.payments) > Number(c.price) - d.discount_amount) {
        throw new ConflictException(
          `${c.month} uchun to'langan summa chegirmadan keyingi narxdan katta. Avval to'lovni bekor qiling.`,
        );
      }
      await tx.studentCharge.update({ where: { id: c.id }, data: d });
    }
    // Chegirma o'zgarsa, keyingi oyga o'tgan sababli darslar puli ham o'zgaradi
    const branchId = currentBranchId();
    for (const c of charges) {
      if (isPkgKey(c.month)) continue; // paketlarda sababli pul yo'q (dars paketda saqlanadi)
      const [y, m] = c.month.split("-").map(Number);
      await this.refreshCredit(tx, branchId, studentId, groupId, monthOf(new Date(Date.UTC(y, m, 15))));
    }
  }

  async createDiscount(dto: CreateDiscountDto, actor: Actor) {
    const branchId = currentBranchId();
    if (dto.type === "PERCENT" && dto.value > 100) throw new BadRequestException("Foiz 100 dan oshmaydi");
    if (dto.affects_salary && dto.teacher_amount == null) {
      throw new BadRequestException("Ustoz oyligiga ta'sir qilsa, ustozga qoladigan summani kiriting");
    }
    if (!dto.affects_salary) dto.teacher_amount = undefined;
    if (dto.to_month && dto.to_month < dto.from_month) {
      throw new BadRequestException("Tugash oyi boshlanish oyidan oldin bo'lmaydi");
    }

    return this.transaction(branchId, async (tx) => {
      const group = await this.loadGroup(tx, branchId, dto.group_id);
      const pkg = group.courses.billing_type === "PACKAGE";
      if ([dto.from_month, dto.to_month].some((k) => k && isPkgKey(k) !== pkg)) {
        throw new BadRequestException(
          pkg ? "Paket kurs: chegirma paket raqamlari bilan beriladi (P0001 ...)" : "Oylik kurs: chegirma oylar bilan beriladi (YYYY-MM)",
        );
      }
      const member = await tx.studentGroup.findFirst({
        where: { student_id: dto.student_id, group_id: dto.group_id, students: { branch_id: branchId } },
      });
      if (!member) throw new BadRequestException("O'quvchi bu guruhda emas");

      const overlap = await tx.discount.findFirst({
        where: {
          student_id: dto.student_id, group_id: dto.group_id, cancelled_at: null,
          from_month: dto.to_month ? { lte: dto.to_month } : undefined,
          OR: [{ to_month: null }, { to_month: { gte: dto.from_month } }],
        },
      });
      if (overlap) throw new ConflictException("Bu davrda o'quvchida chegirma bor. Avval uni bekor qiling.");

      // Oyligi tasdiqlangan oylar qulflangan: chegirma ularga ta'sir qilmaydi, shuning uchun bermaymiz
      const locked = await tx.studentCharge.findMany({
        where: {
          student_id: dto.student_id, group_id: dto.group_id,
          month: dto.to_month ? { gte: dto.from_month, lte: dto.to_month } : { gte: dto.from_month },
          payrollItems: { some: {} },
        },
        select: { month: true },
        orderBy: { month: "asc" },
      });
      if (locked.length) {
        const months = locked.map((c) => c.month).join(", ");
        throw new ConflictException(
          `${months} oyligi tasdiqlangan, chegirma bu oyga ta'sir qilmaydi. ` +
          `Avval oylik tasdig'ini bekor qiling yoki chegirmani keyingi oydan boshlang.`,
        );
      }

      const discount = await tx.discount.create({
        data: { ...dto, branch_id: branchId, created_by: actor.id },
      });
      await this.resyncCharges(tx, dto.student_id, dto.group_id, dto.from_month);
      await this.audit(tx, branchId, actor, "discount.create", "Discount", discount.id, null, discount);
      return { success: true, message: "Chegirma berildi", data: discount };
    });
  }

  async cancelDiscount(id: number, actor: Actor) {
    const branchId = currentBranchId();
    return this.transaction(branchId, async (tx) => {
      const discount = await tx.discount.findFirst({ where: { id, branch_id: branchId } });
      if (!discount) throw new NotFoundException("Chegirma topilmadi");
      if (discount.cancelled_at) throw new ConflictException("Chegirma allaqachon bekor qilingan");

      const updated = await tx.discount.update({
        where: { id }, data: { cancelled_at: new Date(), cancelled_by: actor.id },
      });
      await this.resyncCharges(tx, discount.student_id, discount.group_id, discount.from_month);
      await this.audit(tx, branchId, actor, "discount.cancel", "Discount", id, discount, updated);
      return { success: true, message: "Chegirma bekor qilindi" };
    });
  }

  // ───────── Stavkalar ─────────

  async getRates() {
    const data = await this.prisma.$raw().teacherRate.findMany({
      where: { branch_id: currentBranchId() },
      include: {
        teacher: { select: { id: true, full_name: true } },
        group: { select: { id: true, name: true } },
      },
      orderBy: { id: "asc" },
    });
    return { success: true, data };
  }

  async setRate(dto: SetRateDto, actor: Actor) {
    const branchId = currentBranchId();
    if (dto.type === "PERCENT" && dto.value > 100) throw new BadRequestException("Foiz 100 dan oshmaydi");

    return this.transaction(branchId, async (tx) => {
      const link = await tx.groupTeacher.findFirst({
        where: {
          group_id: dto.group_id, teacher_id: dto.teacher_id,
          group: { branch_id: branchId }, teacher: { branch_id: branchId },
        },
      });
      if (!link) throw new BadRequestException("O'qituvchi bu guruhga biriktirilmagan");

      const key = { group_id_teacher_id: { group_id: dto.group_id, teacher_id: dto.teacher_id } };
      const before = await tx.teacherRate.findUnique({ where: key });
      const rate = await tx.teacherRate.upsert({
        where: key,
        create: { ...dto, branch_id: branchId },
        update: { type: dto.type, value: dto.value },
      });
      await this.audit(tx, branchId, actor, "rate.set", "TeacherRate", rate.id, before, rate);
      return { success: true, message: "Stavka saqlandi", data: rate };
    });
  }

  // ───────── Oylik ─────────

  /**
   * Ustozga shu oy tegadigan qatorlar:
   *  - shu oyning hisoblari (stavkasi bor va hozir biriktirilgan guruhlar);
   *  - oldin tasdiqlangan oylardagi farqlar (kech to'lov yoki bekor qilingan to'lov).
   * amount = hozirgi haq - oldingi tasdiqlarda yozilgani.
   */
  private async calculate(tx: Tx, branchId: number, teacherId: number, month: string) {
    const rates = await tx.teacherRate.findMany({
      where: {
        branch_id: branchId, teacher_id: teacherId,
        group: { groupTeachers: { some: { teacher_id: teacherId } } },
      },
      include: { group: { select: { courses: { select: { billing_type: true } } } } },
    });
    const rateByGroup = new Map(rates.map((r) => [r.group_id, r]));
    const monthlyGroupIds = rates.filter((r) => r.group.courses.billing_type !== "PACKAGE").map((r) => r.group_id);
    const packageGroupIds = rates.filter((r) => r.group.courses.billing_type === "PACKAGE").map((r) => r.group_id);

    const history = await tx.payroll.findMany({
      where: { branch_id: branchId, teacher_id: teacherId },
      include: { items: { orderBy: { id: "asc" } } },
    });
    const settledMonths = history.map((p) => p.month).filter((m) => m < month);
    const already = new Map<number, number>();
    const frozen = new Map<number, { type: "FIXED" | "PERCENT"; value: number }>();
    for (const item of history.flatMap((p) => p.items).sort((a, b) => a.id - b.id)) {
      already.set(item.charge_id, (already.get(item.charge_id) ?? 0) + Number(item.amount));
      if (!frozen.has(item.charge_id)) {
        frozen.set(item.charge_id, { type: item.rate_type, value: Number(item.rate_value) });
      }
    }

    const charges = await tx.studentCharge.findMany({
      where: {
        branch_id: branchId,
        OR: [
          { month, group_id: { in: monthlyGroupIds } },
          { month: { in: settledMonths }, group_id: { in: monthlyGroupIds } },
          { id: { in: [...already.keys()] }, month: { lt: month } },
        ],
      },
      include: {
        payments: true,
        student: { select: { full_name: true } },
        group: { select: { name: true, week_day: true, start_date: true } },
      },
      orderBy: [{ month: "asc" }, { group_id: "asc" }, { id: "asc" }],
    });

    const attendedMap = await this.attendedCounts(tx, charges);
    const cancelledMap = await this.cancelledDays(tx, charges);

    const items = charges.map((c) => {
      const current = rateByGroup.get(c.group_id);
      // Eski qator o'sha paytdagi stavkada qoladi
      const rate = frozen.get(c.id) ?? { type: current!.type, value: Number(current!.value) };
      const paid = this.paidSum(c.payments);
      // Oydagi barcha dars kunlari (oyning 1-kunidan) — talaba to'lovi bilan bir xil asos
      const planned = plannedLessonCount(
        c.month, c.group.week_day, monthBounds(c.month).first, cancelledMap.get(c.group_id),
      );
      const attended = attendedMap.get(`${c.student_id}:${c.group_id}:${c.month}`) ?? 0;
      const total = earned(
        rate.type, rate.value,
        {
          price: Number(c.price), discount: Number(c.discount_amount), affectsSalary: c.discount_affects_salary,
          teacherAmount: c.discount_teacher_amount != null ? Number(c.discount_teacher_amount) : null,
        },
        { attended, planned },
      );
      return {
        charge_id: c.id, month: c.month, group_id: c.group_id, group: c.group.name,
        student: c.student.full_name, paid, attended, planned,
        rate_type: rate.type, rate_value: rate.value,
        amount: total - (already.get(c.id) ?? 0),
      };
    }).filter((i) => i.month === month || i.amount !== 0 || !already.has(i.charge_id));

    const payrollMonths = new Set(history.map((p) => p.month));
    const pkgItems = await this.calculatePackages(
      tx, branchId, month, packageGroupIds, rateByGroup, frozen, already, payrollMonths,
    );
    const all = [...items, ...pkgItems];
    return { items: all, total: all.reduce((s, i) => s + i.amount, 0) };
  }

  /**
   * Paket kurslar: ustoz faqat talaba kelgan (probniy emas) dars uchun oladi.
   * Bir dars = paket bo'yicha ustoz summasi / paketdagi darslar soni.
   * Yig'ma hisob: (shu oy + tasdiqlangan oylar) darslari uchun jami - tasdiqlarda yozilgani.
   * Shunda dars qaysi oyda o'tilgan bo'lsa, o'sha oyga yoziladi; tasdiqdan keyingi o'zgarish tuzatish bo'ladi;
   * tasdiqlanmagan oy darslari boshqa oyga aralashmaydi.
   */
  private async calculatePackages(
    tx: Tx, branchId: number, month: string, groupIds: number[],
    rateByGroup: Map<number, { type: "FIXED" | "PERCENT"; value: Prisma.Decimal }>,
    frozen: Map<number, { type: "FIXED" | "PERCENT"; value: number }>,
    already: Map<number, number>,
    payrollMonths: Set<string>,
  ) {
    // Boshqa guruhdan o'tkazilgan talabalar: ustoz guruhida eski paketdan olib o'tilgan darslar
    const carriers = groupIds.length
      ? await tx.studentGroup.findMany({
          where: { group_id: { in: groupIds }, carry_charge_id: { not: null }, carry_lessons: { gt: 0 } },
          select: { student_id: true, group_id: true, carry_charge_id: true, groups: { select: { name: true } } },
        })
      : [];

    const charges = await tx.studentCharge.findMany({
      where: {
        branch_id: branchId, month: { startsWith: "P" },
        OR: [
          { group_id: { in: groupIds } },
          { id: { in: [...already.keys()] } },
          { id: { in: carriers.map((c) => c.carry_charge_id as number) } },
        ],
      },
      include: {
        student: { select: { full_name: true } },
        group: { select: { name: true, courses: { select: { package_lessons: true } } } },
      },
      orderBy: [{ group_id: "asc" }, { student_id: "asc" }, { month: "asc" }],
    });

    // Har bir paket hisobiga bog'langan barcha "olib o'tilgan" a'zoliklar (ustoz guruhidan tashqari ham)
    const allCarriers = charges.length
      ? await tx.studentGroup.findMany({
          where: { carry_charge_id: { in: charges.map((c) => c.id) }, carry_lessons: { gt: 0 } },
          select: { student_id: true, group_id: true, carry_charge_id: true, groups: { select: { name: true } } },
        })
      : [];

    const b = monthBounds(month);
    const splitCache = new Map<string, Awaited<ReturnType<FinanceService["packageSplit"]>>>();
    const split = async (studentId: number, groupId: number) => {
      const key = `${studentId}:${groupId}`;
      if (!splitCache.has(key)) splitCache.set(key, await this.packageSplit(tx, studentId, groupId));
      return splitCache.get(key)!;
    };
    const countOf = (ls: { date: string; present: boolean }[]) => {
      const present = ls.filter((l) => l.present);
      return {
        counted: present.filter((l) => l.date.slice(0, 7) === month || payrollMonths.has(l.date.slice(0, 7))).length,
        inMonth: present.filter((l) => l.date >= b.first && l.date <= b.last).length,
      };
    };
    const rateOf = (chargeId: number, groupId: number) => {
      const current = rateByGroup.get(groupId);
      return frozen.get(chargeId) ?? (current ? { type: current.type, value: Number(current.value) } : null);
    };

    const items: any[] = [];
    for (const c of charges) {
      const per = c.group.courses.package_lessons && c.group.courses.package_lessons > 0 ? c.group.courses.package_lessons : 1;
      const no = Number(c.month.slice(1));
      const pricing = {
        price: Number(c.price), discount: Number(c.discount_amount), affectsSalary: c.discount_affects_salary,
        teacherAmount: c.discount_teacher_amount != null ? Number(c.discount_teacher_amount) : null,
      };

      // Manbalar: (1) paket o'z guruhida o'tilgan darslar; (2) boshqa guruhga olib o'tilgan darslar
      const sources: { rate: { type: "FIXED" | "PERCENT"; value: number }; counted: number; inMonth: number; group: string; group_id: number }[] = [];
      // O'z guruhi darslari: ustoz shu guruhda stavkaga ega bo'lsa (yoki tarixda shu guruh uchun yozilgan bo'lsa).
      // Hisob faqat olib o'tilgan darslar orqali kelgan bo'lsa, eski guruh darslari bu ustozga hisoblanmaydi.
      const linked = allCarriers.filter((x) => x.carry_charge_id === c.id && x.student_id === c.student_id);
      const ownRate = rateByGroup.has(c.group_id) || (frozen.has(c.id) && !linked.length)
        ? rateOf(c.id, c.group_id) : null;
      if (ownRate) {
        const own = (await split(c.student_id, c.group_id)).own;
        sources.push({ rate: ownRate, ...countOf(own.slice((no - 1) * per, no * per)), group: c.group.name, group_id: c.group_id });
      }
      for (const cr of linked) {
        // Ustoz hozir shu guruhda, yoki oldin shu hisob uchun faqat olib o'tilgan darslar bo'yicha haq olgan
        const allowed = rateByGroup.has(cr.group_id) || (frozen.has(c.id) && !rateByGroup.has(c.group_id));
        if (!allowed) continue;
        const r = rateOf(c.id, cr.group_id);
        if (!r) continue;
        const carried = (await split(cr.student_id, cr.group_id)).carried;
        sources.push({ rate: r, ...countOf(carried), group: cr.groups.name, group_id: cr.group_id });
      }
      if (!sources.length) continue;

      const total = sources.reduce(
        (s, src) => s + earned(src.rate.type, src.rate.value, pricing, { attended: src.counted, planned: per }),
        0,
      );
      const amount = total - (already.get(c.id) ?? 0);
      const inMonth = sources.reduce((s, src) => s + src.inMonth, 0);
      if (inMonth === 0 && amount === 0) continue;
      // Ko'rsatish: darslar qaysi guruhda o'tilgan bo'lsa, o'sha guruh nomi
      const shown = sources.find((src) => src.inMonth > 0) ?? sources[0];
      items.push({
        charge_id: c.id, month: c.month, package_no: no, group_id: shown.group_id, group: shown.group,
        student: c.student.full_name, paid: null, attended: inMonth, planned: per,
        carried_from: shown.group_id !== c.group_id ? c.group.name : null,
        rate_type: shown.rate.type, rate_value: shown.rate.value, amount,
      });
    }
    return items;
  }

  /**
   * Har bir hisob (talaba+guruh+oy) uchun talaba kelgan darslar soni.
   * Yo'qlama kiritilmagan dars kelmagan hisoblanadi. Kalit: "student:group:YYYY-MM".
   */
  private async attendedCounts(
    tx: Tx, charges: { student_id: number; group_id: number; month: string }[],
  ) {
    const result = new Map<string, number>();
    if (!charges.length) return result;
    const months = charges.map((c) => c.month).sort();
    const rows = await tx.attendance.findMany({
      where: {
        isPresent: true,
        is_trial: false, // probniy dars uchun ustozga pul yozilmaydi
        student_id: { in: [...new Set(charges.map((c) => c.student_id))] },
        lesson: {
          status: "active",
          is_extra: false, // qo'shimcha (bepul) dars uchun ustozga pul yozilmaydi
          group_id: { in: [...new Set(charges.map((c) => c.group_id))] },
          lesson_date: {
            gte: new Date(`${monthBounds(months[0]).first}T00:00:00.000Z`),
            lte: new Date(`${monthBounds(months[months.length - 1]).last}T00:00:00.000Z`),
          },
        },
      },
      select: { student_id: true, lesson: { select: { group_id: true, lesson_date: true } } },
    });
    for (const r of rows) {
      const key = `${r.student_id}:${r.lesson.group_id}:${toIso(r.lesson.lesson_date).slice(0, 7)}`;
      result.set(key, (result.get(key) ?? 0) + 1);
    }
    return result;
  }

  /** Guruh arxividagi (chiqarilgan) talabalar */
  private async archivedIds(tx: Tx, groupId: number) {
    const rows = await tx.studentGroup.findMany({
      where: { group_id: groupId, status: "inactive" },
      select: { student_id: true },
    });
    return new Set(rows.map((r) => r.student_id));
  }

  /** Guruh bo'yicha bekor qilingan kunlar ("YYYY-MM-DD") */
  private async cancelledDays(tx: Tx, charges: { group_id: number }[]) {
    const result = new Map<number, Set<string>>();
    if (!charges.length) return result;
    const rows = await tx.lessonCancel.findMany({
      where: { group_id: { in: [...new Set(charges.map((c) => c.group_id))] } },
      select: { group_id: true, date: true },
    });
    for (const r of rows) {
      if (!result.has(r.group_id)) result.set(r.group_id, new Set());
      result.get(r.group_id)!.add(toIso(r.date));
    }
    return result;
  }

  // ───────── Bekor qilingan darslar ─────────
  async getLessonCancels(groupId: number, month: string) {
    const b = monthBounds(month);
    const rows = await this.prisma.lessonCancel.findMany({
      where: {
        group_id: groupId,
        date: { gte: new Date(`${b.first}T00:00:00.000Z`), lte: new Date(`${b.last}T00:00:00.000Z`) },
      },
      orderBy: { date: "asc" },
    });
    return { success: true, data: rows.map((r) => ({ ...r, date: toIso(r.date) })) };
  }

  async createLessonCancel(dto: CreateLessonCancelDto, actor: Actor) {
    const branchId = currentBranchId();
    const date = new Date(`${dto.date}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || toIso(date) !== dto.date) {
      throw new BadRequestException("Bunday sana yo'q");
    }
    return this.transaction(branchId, async (tx) => {
      await this.loadGroup(tx, branchId, dto.group_id);

      const held = await tx.lesson.findFirst({
        where: { group_id: dto.group_id, lesson_date: date, attendances: { some: {} } },
        select: { id: true },
      });
      if (held) throw new ConflictException("Bu kuni dars o'tilgan va yo'qlama qilingan, bekor qilib bo'lmaydi");

      const exists = await tx.lessonCancel.findFirst({ where: { group_id: dto.group_id, date } });
      if (exists) throw new ConflictException("Bu kun allaqachon bekor qilingan");

      const row = await tx.lessonCancel.create({
        data: { branch_id: branchId, group_id: dto.group_id, date, reason: dto.reason.trim(), created_by: actor.id },
      });
      await this.audit(tx, branchId, actor, "lesson.cancel", "LessonCancel", row.id, null, row);
      await this.refreshGroupCredits(tx, branchId, dto.group_id, dto.date);
      return { success: true, message: "Dars bekor qilindi", data: { ...row, date: dto.date } };
    });
  }

  async deleteLessonCancel(id: number, actor: Actor) {
    const branchId = currentBranchId();
    return this.transaction(branchId, async (tx) => {
      const row = await tx.lessonCancel.findFirst({ where: { id, branch_id: branchId } });
      if (!row) throw new NotFoundException("Bekor qilingan dars topilmadi");
      await tx.lessonCancel.delete({ where: { id } });
      await this.audit(tx, branchId, actor, "lesson.uncancel", "LessonCancel", id, row, null);
      await this.refreshGroupCredits(tx, branchId, row.group_id, toIso(row.date));
      return { success: true, message: "Dars qayta tiklandi" };
    });
  }

  /** Dars kunlari soni o'zgarganda (bekor/tiklash) keyingi oy hisoblaridagi sababli pulni yangilaydi */
  private async refreshGroupCredits(tx: Tx, branchId: number, groupId: number, dateIso: string) {
    const [y, m] = dateIso.split("-").map(Number);
    const next = monthOf(new Date(Date.UTC(y, m, 15)));
    const charges = await tx.studentCharge.findMany({
      where: { group_id: groupId, month: next }, select: { student_id: true },
    });
    for (const c of charges) await this.refreshCredit(tx, branchId, c.student_id, groupId, next);
  }

  // ───────── Probniy dars ─────────
  /** Kelgan talabaning darsini probniy (bepul) qilish. Admin yoki shu guruh ustozi. */
  async setTrial(dto: SetTrialDto, actor: Actor) {
    const branchId = currentBranchId();
    const res = await this.transaction(branchId, async (tx) => {
      await this.loadGroup(tx, branchId, dto.group_id);
      if (actor.role === Role.TEACHER) {
        const own = await tx.groupTeacher.findFirst({ where: { group_id: dto.group_id, teacher_id: actor.id } });
        if (!own) throw new ForbiddenException("Siz bu guruhning ustozi emassiz");
      }
      const lesson = await tx.lesson.findFirst({
        where: { group_id: dto.group_id, lesson_date: new Date(`${dto.date}T00:00:00.000Z`) },
        select: { id: true },
      });
      if (!lesson) throw new NotFoundException("Bu kuni dars topilmadi");
      const att = await tx.attendance.findFirst({ where: { lesson_id: lesson.id, student_id: dto.student_id } });
      if (!att) throw new NotFoundException("Bu talaba uchun yo'qlama kiritilmagan");
      if (!att.isPresent) throw new BadRequestException("Probniy faqat darsga kelgan talabaga belgilanadi");
      if (att.is_trial === dto.is_trial) {
        return { success: true, message: dto.is_trial ? "Allaqachon probniy" : "Allaqachon oddiy dars" };
      }
      const updated = await tx.attendance.update({ where: { id: att.id }, data: { is_trial: dto.is_trial } });
      await this.audit(tx, branchId, actor, "attendance.trial", "Attendance", att.id, att, updated);
      return { success: true, message: dto.is_trial ? "Probniy dars deb belgilandi" : "Oddiy dars qilindi" };
    });
    // Probniy darsga bonus berilmaydi — qayta hisoblaymiz
    await this.bonus.recomputeSafe([dto.student_id], dto.group_id);
    return res;
  }

  // ───────── Sababli yo'qlama ─────────
  async setExcused(dto: SetExcusedDto, actor: Actor) {
    const branchId = currentBranchId();
    const res = await this.transaction(branchId, async (tx) => {
      await this.loadGroup(tx, branchId, dto.group_id);
      const lesson = await tx.lesson.findFirst({
        where: { group_id: dto.group_id, lesson_date: new Date(`${dto.date}T00:00:00.000Z`) },
        select: { id: true },
      });
      if (!lesson) throw new NotFoundException("Bu kuni dars topilmadi");

      const att = await tx.attendance.findFirst({
        where: { lesson_id: lesson.id, student_id: dto.student_id },
      });
      if (!att) throw new NotFoundException("Bu talaba uchun yo'qlama kiritilmagan");
      if (att.isPresent) throw new BadRequestException("Talaba darsga kelgan, sababli qilib bo'lmaydi");
      if (att.excused === dto.excused) {
        return { success: true, message: dto.excused ? "Allaqachon sababli" : "Allaqachon sababsiz" };
      }

      const updated = await tx.attendance.update({ where: { id: att.id }, data: { excused: dto.excused } });
      await this.audit(tx, branchId, actor, "attendance.excused", "Attendance", att.id, att, updated);
      // Sababli darslar puli keyingi oy to'lovidan ayriladi
      const [y, m] = dto.date.split("-").map(Number);
      await this.refreshCredit(tx, branchId, dto.student_id, dto.group_id, monthOf(new Date(Date.UTC(y, m, 15))));
      return { success: true, message: dto.excused ? "Sababli deb belgilandi" : "Sababsiz deb belgilandi" };
    });
    // Sababli kelmaslik ketma-ketlikni buzmaydi — bonusni qayta hisoblaymiz
    await this.bonus.recomputeSafe([dto.student_id], dto.group_id);
    return res;
  }

  /** Stavkasi bor guruhlarda shu oyning hali yaratilmagan hisoblarini yaratadi */
  private async materialize(tx: Tx, branchId: number, teacherId: number, month: string) {
    const rates = await tx.teacherRate.findMany({
      where: {
        branch_id: branchId, teacher_id: teacherId,
        group: { status: "active", groupTeachers: { some: { teacher_id: teacherId } } },
      },
      include: { group: { include: { courses: { select: { billing_type: true, package_lessons: true } } } } },
    });
    for (const { group } of rates) {
      // Paket kurslar: shu oyda kelgan darslari tushgan paketlar hisobi yaratiladi
      if (group.courses.billing_type === "PACKAGE") {
        await this.materializePackages(tx, branchId, group.id, group.courses.package_lessons, month);
        continue;
      }
      if (month < monthOf(group.start_date)) continue;
      const members = await tx.studentGroup.findMany({
        where: { group_id: group.id, status: "active", students: { status: "active", branch_id: branchId } },
      });
      const ids = new Set(members.filter((m) => monthOf(m.created_at) <= month).map((m) => m.student_id));
      // O'tkazilgan talabalar: hisob billing_from oyidan boshlanadi
      const billingFrom = new Map(
        (await tx.studentGroup.findMany({
          where: { group_id: group.id, billing_from: { not: null } },
          select: { student_id: true, billing_from: true },
        })).map((m) => [m.student_id, m.billing_from as string]),
      );

      // Shu oyda darsga kelgan, lekin hozir guruhdan chiqqan talabalar ham hisoblanadi
      const b = monthBounds(month);
      const present = await tx.attendance.findMany({
        where: {
          isPresent: true,
          is_trial: false,
          lesson: {
            group_id: group.id, status: "active",
            is_extra: false,
            lesson_date: { gte: new Date(`${b.first}T00:00:00.000Z`), lte: new Date(`${b.last}T00:00:00.000Z`) },
          },
          students: { branch_id: branchId, studentGroups: { some: { group_id: group.id } } },
        },
        select: { student_id: true },
        distinct: ["student_id"],
      });
      for (const p of present) ids.add(p.student_id);

      for (const studentId of ids) {
        const from = billingFrom.get(studentId);
        if (from && month < from) continue;
        await this.ensureCharge(tx, branchId, studentId, group.id, month);
      }
    }
  }

  private async materializePackages(tx: Tx, branchId: number, groupId: number, perPackage: number | null, month: string) {
    const b = monthBounds(month);
    const present = await tx.attendance.findMany({
      where: {
        isPresent: true,
        is_trial: false,
        lesson: {
          group_id: groupId, status: "active",
          lesson_date: { gte: new Date(`${b.first}T00:00:00.000Z`), lte: new Date(`${b.last}T00:00:00.000Z`) },
        },
        students: { branch_id: branchId, studentGroups: { some: { group_id: groupId } } },
      },
      select: { student_id: true },
      distinct: ["student_id"],
    });
    for (const { student_id } of present) {
      const usage = await this.packageUsage(tx, student_id, groupId, perPackage);
      const nos = new Set<number>();
      usage.lessons.forEach((l, idx) => {
        if (l.present && l.date >= b.first && l.date <= b.last) nos.add(Math.floor(idx / usage.perPackage) + 1);
      });
      for (const n of nos) await this.ensurePackageCharge(tx, branchId, student_id, groupId, n);
    }
  }

  private checkMonth(month: string) {
    if (month > currentMonth()) throw new BadRequestException("Kelajak oy uchun oylik hisoblanmaydi");
  }

  // ───────── Hisobot (faqat asosiy admin) ─────────

  /**
   * Oy bo'yicha hisobot. Bazaga hech narsa yozilmaydi.
   *  - tushum: shu oyda kiritilgan (paid_at) bekor qilinmagan to'lovlar, usullar bo'yicha;
   *  - guruhlar: oylik kurs = shu oy hisobi; paket kurs = boshlangan paketlar (umumiy);
   *  - qarzdorlar: hozirgi holat (oylik: guruh boshidan joriy oygacha, ko'pi bilan 24 oy; paketlar);
   *  - ustozlar oyligi: Oyliklar sahifasi bilan bir xil (getPayroll);
   *  - grafik: oxirgi 6 oy tushum va oylik.
   */
  async getReport(month: string) {
    this.checkMonth(month);
    const branchId = currentBranchId();
    const db = this.prisma.$raw();

    // Oxirgi 6 oy (tanlangan oy bilan tugaydi)
    const months: string[] = [month];
    while (months.length < 6) {
      const [y, m] = months[0].split("-").map(Number);
      months.unshift(monthOf(new Date(Date.UTC(y, m - 2, 15))));
    }
    const first = monthBounds(months[0]).first;
    const last = monthBounds(month).last;
    const pays = await db.payment.findMany({
      where: {
        branch_id: branchId, cancelled_at: null,
        paid_at: { gte: new Date(`${first}T00:00:00.000Z`), lte: new Date(`${last}T00:00:00.000Z`) },
      },
      select: { amount: true, method: true, paid_at: true, charge: { select: { group_id: true } } },
    });
    const incomeBy = new Map<string, number>();
    const methods: Record<string, number> = { CASH: 0, CARD: 0, TRANSFER: 0 };
    const groupIncome = new Map<number, number>();
    let paymentsCount = 0;
    for (const p of pays) {
      const pm = toIso(p.paid_at).slice(0, 7);
      const amount = Number(p.amount);
      incomeBy.set(pm, (incomeBy.get(pm) ?? 0) + amount);
      if (pm !== month) continue;
      paymentsCount++;
      methods[p.method] = (methods[p.method] ?? 0) + amount;
      groupIncome.set(p.charge.group_id, (groupIncome.get(p.charge.group_id) ?? 0) + amount);
    }

    // Guruhlar va qarzdorlar
    // Hamma guruhlar: qarzdorlar hozirgi holat bo'yicha (tanlangan oydan qat'i nazar)
    const groups = await db.group.findMany({
      where: { branch_id: branchId },
      include: { courses: { select: { name: true, billing_type: true } } },
      orderBy: { name: "asc" },
    });
    const thisMonth = currentMonth();
    const groupRows: any[] = [];
    const debtors = new Map<string, any>();
    const addDebt = (studentId: number, name: string, g: { id: number; name: string }, period: string, debt: number) => {
      const k = `${studentId}:${g.id}`;
      const row = debtors.get(k) ?? { student: { id: studentId, full_name: name }, group: { id: g.id, name: g.name }, periods: [], debt: 0 };
      row.periods.push(period);
      row.debt += debt;
      debtors.set(k, row);
    };

    for (const g of groups) {
      if (g.courses.billing_type === "PACKAGE") {
        const rows = (await this.getPackages(g.id)).data;
        let due = 0, paid = 0, debt = 0;
        for (const r of rows) {
          for (const p of r.packages) {
            if (p.started) due += p.due;
            paid += p.paid;
            debt += p.debt;
            if (p.debt > 0) addDebt(r.student.id, r.student.full_name, g, p.key, p.debt);
          }
        }
        const students = rows.filter((r: any) => !r.archived).length;
        if (monthOf(g.start_date) > month) continue;
        if (!students && !paid && !debt && !groupIncome.get(g.id)) continue;
        groupRows.push({
          id: g.id, name: g.name, course: g.courses.name, billing_type: "PACKAGE", status: g.status,
          students, due, paid, debt, income: groupIncome.get(g.id) ?? 0,
        });
        continue;
      }

      // Oylik: tanlangan oy jadval uchun; qarzdorlar uchun guruh boshidan joriy oygacha
      let m = monthOf(g.start_date);
      const fromCap = monthOf(new Date(Date.UTC(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5, 7)) - 24, 15)));
      if (m < fromCap) m = fromCap;
      let monthRow: any = null;
      for (let guard = 0; m <= thisMonth && guard < 30; guard++) {
        const rows = (await this.getCharges(g.id, m)).data;
        for (const r of rows) if (r.debt > 0) addDebt(r.student.id, r.student.full_name, g, m, r.debt);
        if (m === month) {
          monthRow = {
            students: rows.filter((r: any) => !r.archived).length,
            due: rows.reduce((s: number, r: any) => s + r.due, 0),
            paid: rows.reduce((s: number, r: any) => s + r.paid, 0),
            debt: rows.reduce((s: number, r: any) => s + r.debt, 0),
          };
        }
        m = nextMonthOf(m);
      }
      if (!monthRow && month >= monthOf(g.start_date)) {
        const rows = (await this.getCharges(g.id, month)).data;
        monthRow = {
          students: rows.filter((r: any) => !r.archived).length,
          due: rows.reduce((s: number, r: any) => s + r.due, 0),
          paid: rows.reduce((s: number, r: any) => s + r.paid, 0),
          debt: rows.reduce((s: number, r: any) => s + r.debt, 0),
        };
      }
      if (!monthRow || (!monthRow.students && !monthRow.paid && !monthRow.debt && !groupIncome.get(g.id))) continue;
      groupRows.push({
        id: g.id, name: g.name, course: g.courses.name, billing_type: "MONTHLY", status: g.status,
        ...monthRow, income: groupIncome.get(g.id) ?? 0,
      });
    }

    const debtorList = [...debtors.values()].sort((a, b) => b.debt - a.debt);
    const linked = await this.notify.linkedStudentIds(debtorList.map((d) => d.student.id));
    for (const d of debtorList) d.tg_linked = linked.has(d.student.id);

    // Ustozlar oyligi: tanlangan oy Oyliklar sahifasi bilan bir xil (tasdiqlanmagan bo'lsa qoralama).
    // Grafikdagi boshqa oylar: faqat tasdiqlangan oyliklar (eski oy qoralamasi keyingi oylar darslarini ham qo'shadi)
    const saved = await db.payroll.groupBy({
      by: ["month"],
      where: { branch_id: branchId, month: { in: months } },
      _sum: { total: true },
    });
    const payrollBy = new Map<string, number>(saved.map((s) => [s.month, Number(s._sum.total ?? 0)]));
    const res = await this.getPayroll(month, undefined, branchId);
    const teachers = res.data.map((t: any) => ({
      teacher: t.teacher, status: t.status, total: t.total ?? 0, items: t.items?.length ?? 0,
    }));
    payrollBy.set(month, teachers.reduce((s: number, t: any) => s + t.total, 0));

    const income = incomeBy.get(month) ?? 0;
    const payroll = payrollBy.get(month) ?? 0;
    return {
      success: true,
      data: {
        month,
        totals: {
          income, payments: paymentsCount,
          debt: debtorList.reduce((s, d) => s + d.debt, 0), debtors: debtorList.length,
          payroll, net: income - payroll,
        },
        methods,
        chart: months.map((pm) => ({ month: pm, income: incomeBy.get(pm) ?? 0, payroll: payrollBy.get(pm) ?? 0 })),
        groups: groupRows,
        debtors: debtorList,
        teachers,
      },
    };
  }

  /** Hamma ustozlar bo'yicha oylik. Tasdiqlanmaganlar uchun bazaga hech narsa yozilmaydi. */
  async getPayroll(month: string, onlyTeacherId?: number, branchId = currentBranchId()) {
    this.checkMonth(month);
    const teachers = await this.prisma.$raw().teacher.findMany({
      where: {
        branch_id: branchId, id: onlyTeacherId,
        OR: [{ rates: { some: {} } }, { payrolls: { some: {} } }],
      },
      select: { id: true, full_name: true },
      orderBy: { full_name: "asc" },
    });

    const data: any[] = [];
    for (const teacher of teachers) {
      const saved = await this.prisma.$raw().payroll.findUnique({
        where: { teacher_id_month: { teacher_id: teacher.id, month } },
        include: { items: { include: { charge: { include: {
          student: { select: { full_name: true } }, group: { select: { name: true } },
        } } } } },
      });
      if (saved) {
        data.push({
          teacher, payroll_id: saved.id, status: saved.status, total: Number(saved.total),
          items: saved.items.map((i) => ({
            charge_id: i.charge_id, month: i.charge.month, group_id: i.charge.group_id,
            package_no: isPkgKey(i.charge.month) ? Number(i.charge.month.slice(1)) : null,
            group: i.charge.group.name, student: i.charge.student.full_name,
            rate_type: i.rate_type, rate_value: Number(i.rate_value), amount: Number(i.amount),
          })),
        });
        continue;
      }
      // Qoralama: hisoblar tranzaksiyada yaratilib, oxirida hammasi ortga qaytariladi
      const rollback = new Error("preview");
      let preview: Awaited<ReturnType<FinanceService["calculate"]>> | undefined;
      await this.transaction(branchId, async (tx) => {
        await this.materialize(tx, branchId, teacher.id, month);
        preview = await this.calculate(tx, branchId, teacher.id, month);
        throw rollback;
      }).catch((e) => { if (e !== rollback) throw e; });
      data.push({ teacher, payroll_id: null, status: "DRAFT", ...preview });
    }
    return { success: true, data };
  }

  /** O'qituvchi faqat o'z jamini guruhlar kesimida ko'radi (to'lov tafsilotisiz) */
  async getMyPayroll(month: string, actor: Actor) {
    if (actor.role !== Role.TEACHER) throw new ForbiddenException();
    const res = await this.getPayroll(month, actor.id);
    const row = res.data[0];
    // Guruh -> talabalar. To'lov va chegirma ma'lumoti ustozga berilmaydi.
    type MyStudent = {
      student: string; month: string; package_no: number | null;
      attended: number | null; planned: number | null; amount: number;
    };
    const groups = new Map<string, { group: string; amount: number; students: MyStudent[] }>();
    for (const i of row?.items ?? []) {
      if (!groups.has(i.group)) groups.set(i.group, { group: i.group, amount: 0, students: [] });
      const g = groups.get(i.group)!;
      g.amount += i.amount;
      g.students.push({
        student: i.student, month: i.month, package_no: i.package_no ?? null,
        attended: i.attended ?? null, planned: i.planned ?? null, amount: i.amount,
      });
    }
    return {
      success: true,
      data: {
        month, status: row?.status ?? "DRAFT", total: row?.total ?? 0,
        groups: [...groups.values()],
      },
    };
  }

  async approvePayroll(dto: ApprovePayrollDto, actor: Actor) {
    const branchId = currentBranchId();
    this.checkMonth(dto.month);

    return this.transaction(branchId, async (tx) => {
      const teacher = await tx.teacher.findFirst({ where: { id: dto.teacher_id, branch_id: branchId } });
      if (!teacher) throw new NotFoundException("O'qituvchi topilmadi");
      const exists = await tx.payroll.findUnique({
        where: { teacher_id_month: { teacher_id: teacher.id, month: dto.month } },
      });
      if (exists) throw new ConflictException("Bu oy oyligi allaqachon tasdiqlangan");

      await this.materialize(tx, branchId, teacher.id, dto.month);
      const { items, total } = await this.calculate(tx, branchId, teacher.id, dto.month);
      if (!items.length) throw new BadRequestException("Hisoblanadigan qator yo'q: stavka va o'quvchilarni tekshiring");

      const payroll = await tx.payroll.create({
        data: {
          branch_id: branchId, teacher_id: teacher.id, month: dto.month, total, approved_by: actor.id,
          items: {
            create: items.map((i) => ({
              branch_id: branchId, charge_id: i.charge_id, rate_type: i.rate_type,
              rate_value: i.rate_value, amount: i.amount,
            })),
          },
        },
      });
      await this.audit(tx, branchId, actor, "payroll.approve", "Payroll", payroll.id, null, payroll);
      return { success: true, message: "Oylik tasdiqlandi", data: payroll };
    });
  }

  private async loadPayroll(tx: Tx, branchId: number, id: number) {
    const payroll = await tx.payroll.findFirst({ where: { id, branch_id: branchId } });
    if (!payroll) throw new NotFoundException("Oylik topilmadi");
    if (payroll.status === "PAID") throw new ConflictException("Bu oylik allaqachon to'langan");
    return payroll;
  }

  async markPaid(id: number, actor: Actor) {
    const branchId = currentBranchId();
    return this.transaction(branchId, async (tx) => {
      const before = await this.loadPayroll(tx, branchId, id);
      const after = await tx.payroll.update({
        where: { id }, data: { status: "PAID", paid_by: actor.id, paid_at: new Date() },
      });
      await this.audit(tx, branchId, actor, "payroll.paid", "Payroll", id, before, after);
      return { success: true, message: "Oylik to'langan deb belgilandi" };
    });
  }

  /** To'lanmagan tasdiqni bekor qilish (xatoni tuzatib qayta tasdiqlash uchun) */
  async cancelPayroll(id: number, actor: Actor) {
    const branchId = currentBranchId();
    return this.transaction(branchId, async (tx) => {
      const payroll = await this.loadPayroll(tx, branchId, id);
      const items = await tx.payrollItem.findMany({ where: { payroll_id: id } });
      await tx.payroll.delete({ where: { id } });
      await this.audit(tx, branchId, actor, "payroll.cancel", "Payroll", id, { ...payroll, items }, null);
      return { success: true, message: "Tasdiq bekor qilindi" };
    });
  }

  async getAudit(page = 1) {
    const data = await this.prisma.$raw().auditLog.findMany({
      where: { branch_id: currentBranchId() },
      orderBy: { id: "desc" },
      take: 50,
      skip: (Math.max(1, page) - 1) * 50,
    });
    return { success: true, data };
  }
}