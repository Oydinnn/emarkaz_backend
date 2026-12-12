CREATE TYPE "RateType" AS ENUM ('FIXED', 'PERCENT');
CREATE TYPE "DiscountType" AS ENUM ('AMOUNT', 'PERCENT');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'TRANSFER');
CREATE TYPE "PayrollStatus" AS ENUM ('APPROVED', 'PAID');

ALTER TABLE "User" ADD COLUMN "is_branch_owner" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Student" ADD COLUMN "created_by_user_id" INTEGER;
ALTER TABLE "Teacher" ADD COLUMN "created_by_user_id" INTEGER;

CREATE TABLE "TeacherRate" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "group_id" INTEGER NOT NULL,
    "teacher_id" INTEGER NOT NULL,
    "type" "RateType" NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "update_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TeacherRate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Discount" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "group_id" INTEGER NOT NULL,
    "type" "DiscountType" NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "affects_salary" BOOLEAN NOT NULL,
    "from_month" TEXT NOT NULL,
    "to_month" TEXT,
    "created_by" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_by" INTEGER,
    "cancelled_at" TIMESTAMP(3),
    CONSTRAINT "Discount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudentCharge" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "group_id" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discount_affects_salary" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentCharge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Payment" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "charge_id" INTEGER NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "paid_at" DATE NOT NULL,
    "note" TEXT,
    "created_by" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_by" INTEGER,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Payroll" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "teacher_id" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "status" "PayrollStatus" NOT NULL DEFAULT 'APPROVED',
    "approved_by" INTEGER NOT NULL,
    "approved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_by" INTEGER,
    "paid_at" TIMESTAMP(3),
    CONSTRAINT "Payroll_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PayrollItem" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "payroll_id" INTEGER NOT NULL,
    "charge_id" INTEGER NOT NULL,
    "rate_type" "RateType" NOT NULL,
    "rate_value" DECIMAL(14,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    CONSTRAINT "PayrollItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditLog" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "actor_id" INTEGER NOT NULL,
    "actor_role" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" INTEGER NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TeacherRate_branch_id_idx" ON "TeacherRate"("branch_id");
CREATE UNIQUE INDEX "TeacherRate_group_id_teacher_id_key" ON "TeacherRate"("group_id", "teacher_id");
CREATE INDEX "Discount_branch_id_idx" ON "Discount"("branch_id");
CREATE INDEX "Discount_student_id_group_id_idx" ON "Discount"("student_id", "group_id");
CREATE INDEX "StudentCharge_branch_id_idx" ON "StudentCharge"("branch_id");
CREATE INDEX "StudentCharge_group_id_month_idx" ON "StudentCharge"("group_id", "month");
CREATE UNIQUE INDEX "StudentCharge_student_id_group_id_month_key" ON "StudentCharge"("student_id", "group_id", "month");
CREATE INDEX "Payment_branch_id_idx" ON "Payment"("branch_id");
CREATE INDEX "Payment_charge_id_idx" ON "Payment"("charge_id");
CREATE INDEX "Payroll_branch_id_idx" ON "Payroll"("branch_id");
CREATE UNIQUE INDEX "Payroll_teacher_id_month_key" ON "Payroll"("teacher_id", "month");
CREATE INDEX "PayrollItem_branch_id_idx" ON "PayrollItem"("branch_id");
CREATE INDEX "PayrollItem_payroll_id_idx" ON "PayrollItem"("payroll_id");
CREATE INDEX "PayrollItem_charge_id_idx" ON "PayrollItem"("charge_id");
CREATE INDEX "AuditLog_branch_id_created_at_idx" ON "AuditLog"("branch_id", "created_at");

ALTER TABLE "TeacherRate" ADD CONSTRAINT "TeacherRate_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TeacherRate" ADD CONSTRAINT "TeacherRate_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentCharge" ADD CONSTRAINT "StudentCharge_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentCharge" ADD CONSTRAINT "StudentCharge_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "StudentCharge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payroll" ADD CONSTRAINT "Payroll_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollItem" ADD CONSTRAINT "PayrollItem_payroll_id_fkey" FOREIGN KEY ("payroll_id") REFERENCES "Payroll"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollItem" ADD CONSTRAINT "PayrollItem_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "StudentCharge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
