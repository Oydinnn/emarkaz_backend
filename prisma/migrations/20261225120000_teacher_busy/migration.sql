-- Ustozlar grafigi: ustozning band vaqtlari (boshqa ish, yo'l va h.k.)
CREATE TABLE "TeacherBusy" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "teacher_id" INTEGER NOT NULL,
    "week_day" TEXT NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherBusy_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TeacherBusy_branch_id_teacher_id_idx" ON "TeacherBusy"("branch_id", "teacher_id");

ALTER TABLE "TeacherBusy" ADD CONSTRAINT "TeacherBusy_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
