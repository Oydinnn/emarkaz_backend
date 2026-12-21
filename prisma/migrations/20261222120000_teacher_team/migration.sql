-- Ustozlar jamoasi: telefon ko'rinishi va "Rahmat" kartalari
ALTER TABLE "Teacher" ADD COLUMN "show_phone" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "TeacherThanks" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "to_teacher_id" INTEGER NOT NULL,
    "from_teacher_id" INTEGER,
    "from_user_id" INTEGER,
    "reason" TEXT NOT NULL,
    "text" TEXT,
    "day" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherThanks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TeacherThanks_from_teacher_id_to_teacher_id_day_key" ON "TeacherThanks"("from_teacher_id", "to_teacher_id", "day");
CREATE INDEX "TeacherThanks_branch_id_created_at_idx" ON "TeacherThanks"("branch_id", "created_at");
CREATE INDEX "TeacherThanks_to_teacher_id_idx" ON "TeacherThanks"("to_teacher_id");

ALTER TABLE "TeacherThanks" ADD CONSTRAINT "TeacherThanks_to_teacher_id_fkey" FOREIGN KEY ("to_teacher_id") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TeacherThanks" ADD CONSTRAINT "TeacherThanks_from_teacher_id_fkey" FOREIGN KEY ("from_teacher_id") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
