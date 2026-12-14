-- Faqat yangi tur, ustun va jadval qo'shiladi. Mavjud ma'lumotlar o'zgarmaydi.

CREATE TYPE "BillingType" AS ENUM ('MONTHLY', 'PACKAGE');

-- Mavjud kurslar avtomatik MONTHLY bo'ladi
ALTER TABLE "Course" ADD COLUMN "billing_type" "BillingType" NOT NULL DEFAULT 'MONTHLY';
ALTER TABLE "Course" ADD COLUMN "package_lessons" INTEGER;

-- Mavjud yo'qlamalar sababsiz hisoblanadi
ALTER TABLE "Attendance" ADD COLUMN "excused" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "LessonCancel" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "group_id" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LessonCancel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LessonCancel_group_id_date_key" ON "LessonCancel"("group_id", "date");
CREATE INDEX "LessonCancel_branch_id_idx" ON "LessonCancel"("branch_id");

ALTER TABLE "LessonCancel" ADD CONSTRAINT "LessonCancel_group_id_fkey"
    FOREIGN KEY ("group_id") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
