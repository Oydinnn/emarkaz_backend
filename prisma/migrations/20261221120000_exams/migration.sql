-- Imtihonlar (markazda / onlayn) va natijalar
ALTER TYPE "BonusKind" ADD VALUE 'EXAM';

CREATE TYPE "ExamMode" AS ENUM ('OFFLINE', 'ONLINE');
CREATE TYPE "ExamResultStatus" AS ENUM ('SUBMITTED', 'RETURNED', 'GRADED');

CREATE TABLE "Exam" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "group_id" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "mode" "ExamMode" NOT NULL DEFAULT 'OFFLINE',
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "max_score" INTEGER NOT NULL DEFAULT 100,
    "pass_score" INTEGER NOT NULL DEFAULT 60,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" INTEGER,
    "created_role" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "update_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Exam_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ExamResult" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "exam_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "status" "ExamResultStatus" NOT NULL,
    "answer_text" TEXT,
    "answer_link" TEXT,
    "file" TEXT,
    "submitted_at" TIMESTAMP(3),
    "score" INTEGER,
    "comment" TEXT,
    "graded_by" INTEGER,
    "graded_role" TEXT,
    "graded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "update_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExamResult_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Exam_group_id_idx" ON "Exam"("group_id");
CREATE INDEX "Exam_branch_id_idx" ON "Exam"("branch_id");
CREATE UNIQUE INDEX "ExamResult_exam_id_student_id_key" ON "ExamResult"("exam_id", "student_id");
CREATE INDEX "ExamResult_student_id_idx" ON "ExamResult"("student_id");

ALTER TABLE "Exam" ADD CONSTRAINT "Exam_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExamResult" ADD CONSTRAINT "ExamResult_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExamResult" ADD CONSTRAINT "ExamResult_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
