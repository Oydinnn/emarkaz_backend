import {
  Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { BranchOwnerGuard } from "src/common/guards/branch-owner.guard";
import { Roles } from "src/common/decorators/role";
import { FinanceService } from "./finance.service";
import { GroupReminderService } from "./group-reminder.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import {
  ApprovePayrollDto, CancelDto, ChargesQueryDto, CreateDiscountDto, CreateLessonCancelDto, CreatePaymentDto,
  GroupQueryDto, LessonCancelQueryDto, MonthQueryDto, SetExcusedDto, SetRateDto, SetTrialDto,
} from "./dto/finance.dto";

/** Standart: ADMIN va SUPERADMIN. "Owner" belgili amallar faqat asosiy admin uchun. */
@ApiBearerAuth()
@Controller("finance")
@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.SUPERADMIN)
export class FinanceController {
  constructor(private readonly service: FinanceService, private readonly reminders: GroupReminderService) {}

  /** Frontend tugmalarni ko'rsatish uchun: men asosiy adminmanmi? */
  @Get("access")
  access(@Req() req) {
    return this.service.access(req.user);
  }

  /** Bosh sahifa: to'lov kutilayotgan o'quvchilar (hamma guruhlar) */
  @Get("debtors")
  getDebtors() {
    return this.reminders.debtors();
  }

  /** Guruhga to'lov eslatmasi: oldindan ko'rish */
  @Get("group-reminder")
  groupReminderPreview(@Query("group_id", ParseIntPipe) groupId: number, @Query("month") month?: string) {
    return this.reminders.preview(groupId, month);
  }

  /** Guruhga to'lov eslatmasi: Telegram chatiga yuborish */
  @Post("group-reminder")
  groupReminderSend(
    @Body() body: { group_id: number; month?: string; student_ids: number[] },
    @Req() req,
  ) {
    const ids = Array.isArray(body?.student_ids) ? body.student_ids.map(Number).filter(Number.isInteger) : [];
    return this.reminders.send(Number(body?.group_id), body?.month, ids, req.user);
  }

  @Get("packages")
  getPackages(@Query() q: GroupQueryDto) {
    return this.service.getPackages(q.group_id);
  }

  @Get("charges")
  getCharges(@Query() q: ChargesQueryDto) {
    return this.service.getCharges(q.group_id, q.month);
  }

  @Post("payments")
  createPayment(@Body() dto: CreatePaymentDto, @Req() req) {
    return this.service.createPayment(dto, req.user);
  }

  @UseGuards(BranchOwnerGuard)
  @Patch("payments/:id/cancel")
  cancelPayment(@Param("id", ParseIntPipe) id: number, @Body() dto: CancelDto, @Req() req) {
    return this.service.cancelPayment(id, dto.reason, req.user);
  }

  @Get("discounts")
  getDiscounts(@Query("group_id") groupId?: string) {
    return this.service.getDiscounts(Number(groupId) || undefined);
  }

  @UseGuards(BranchOwnerGuard)
  @Post("discounts")
  createDiscount(@Body() dto: CreateDiscountDto, @Req() req) {
    return this.service.createDiscount(dto, req.user);
  }

  @UseGuards(BranchOwnerGuard)
  @Patch("discounts/:id/cancel")
  cancelDiscount(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.service.cancelDiscount(id, req.user);
  }

  // ───────── Bekor qilingan darslar va sababli yo'qlama ─────────
  @Roles(Role.ADMIN, Role.SUPERADMIN, Role.TEACHER)
  @Get("lesson-cancels")
  getLessonCancels(@Query() q: LessonCancelQueryDto) {
    return this.service.getLessonCancels(q.group_id, q.month);
  }

  @UseGuards(BranchOwnerGuard)
  @Post("lesson-cancels")
  createLessonCancel(@Body() dto: CreateLessonCancelDto, @Req() req) {
    return this.service.createLessonCancel(dto, req.user);
  }

  @UseGuards(BranchOwnerGuard)
  @Delete("lesson-cancels/:id")
  deleteLessonCancel(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.service.deleteLessonCancel(id, req.user);
  }

  @Roles(Role.ADMIN, Role.SUPERADMIN, Role.TEACHER)
  @Patch("attendance/trial")
  setTrial(@Body() dto: SetTrialDto, @Req() req) {
    return this.service.setTrial(dto, req.user);
  }

  @UseGuards(BranchOwnerGuard)
  @Patch("attendance/excused")
  setExcused(@Body() dto: SetExcusedDto, @Req() req) {
    return this.service.setExcused(dto, req.user);
  }

  @UseGuards(BranchOwnerGuard)
  @Get("rates")
  getRates() {
    return this.service.getRates();
  }

  @UseGuards(BranchOwnerGuard)
  @Put("rates")
  setRate(@Body() dto: SetRateDto, @Req() req) {
    return this.service.setRate(dto, req.user);
  }

  /**
   * Avtomatik eslatmalarni tekshirish (shu filial). dry_run=true (standart): faqat ro'yxat, yubormaydi.
   * date: YYYY-MM-DD (standart: bugun). Har kuni 10:00 da o'zi ishlaydi.
   */
  @UseGuards(BranchOwnerGuard)
  @Post("reminders/run")
  runReminders(@Query("date") date?: string, @Query("dry_run") dryRun?: string) {
    return this.service.runReminders(
      date || tashkentDateKey(new Date()),
      dryRun !== "false",
      [currentBranchId()],
    );
  }

  /** "Eslatma yuborish": talaba va ota-onasiga joriy qarz haqida Telegram xabar */
  @Post("students/:id/remind")
  remindStudent(@Param("id", ParseIntPipe) id: number) {
    return this.service.remindStudent(id);
  }

  /** Talabaning umumiy hisobi (barcha guruhlar, oylar/paketlar, to'lovlar) */
  @Get("students/:id/balance")
  getStudentBalance(@Param("id", ParseIntPipe) id: number) {
    return this.service.getStudentBalance(id);
  }

  /** Talaba o'z hisobini ko'radi */
  @Roles(Role.STUDENT)
  @Get("my/balance")
  getMyBalance(@Req() req) {
    return this.service.getStudentBalance(req.user.id, true);
  }

  @Roles(Role.TEACHER)
  @Get("payroll/me")
  getMyPayroll(@Query() q: MonthQueryDto, @Req() req) {
    return this.service.getMyPayroll(q.month, req.user);
  }

  /** Hisobot: tushum, qarz, ustozlar oyligi (faqat asosiy admin) */
  @UseGuards(BranchOwnerGuard)
  @Get("report")
  getReport(@Query() q: MonthQueryDto) {
    return this.service.getReport(q.month);
  }

  @UseGuards(BranchOwnerGuard)
  @Get("payroll")
  getPayroll(@Query() q: MonthQueryDto) {
    return this.service.getPayroll(q.month);
  }

  @UseGuards(BranchOwnerGuard)
  @Post("payroll/approve")
  approvePayroll(@Body() dto: ApprovePayrollDto, @Req() req) {
    return this.service.approvePayroll(dto, req.user);
  }

  @UseGuards(BranchOwnerGuard)
  @Patch("payroll/:id/paid")
  markPaid(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.service.markPaid(id, req.user);
  }

  @UseGuards(BranchOwnerGuard)
  @Delete("payroll/:id")
  cancelPayroll(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.service.cancelPayroll(id, req.user);
  }

  @Get("audit")
  getAudit(@Query("page") page?: string) {
    return this.service.getAudit(Number(page) || 1);
  }
}