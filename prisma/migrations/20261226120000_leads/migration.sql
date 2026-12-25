-- Arizalar (lidlar): qo'ng'iroq qilgan / yozilgan odamlar, probniy va natija
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'TRIAL', 'JOINED', 'LOST');

CREATE TABLE "Lead" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "age" INTEGER,
    "course_id" INTEGER,
    "wish" TEXT,
    "source" TEXT NOT NULL DEFAULT 'OTHER',
    "note" TEXT,
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "trial_group_id" INTEGER,
    "trial_date" DATE,
    "student_id" INTEGER,
    "lost_reason" TEXT,
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Lead_branch_id_status_idx" ON "Lead"("branch_id", "status");
CREATE INDEX "Lead_branch_id_phone_idx" ON "Lead"("branch_id", "phone");

ALTER TABLE "Lead" ADD CONSTRAINT "Lead_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_trial_group_id_fkey" FOREIGN KEY ("trial_group_id") REFERENCES "Group"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE SET NULL ON UPDATE CASCADE;
