-- Bonus so'm (talabalar uchun mukofot hisobi)
CREATE TYPE "BonusKind" AS ENUM ('ATTENDANCE', 'STREAK', 'MONTH_PERFECT', 'MONTH_PUNCTUAL', 'MANUAL');

CREATE TABLE "BonusTransaction" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "group_id" INTEGER,
    "amount" INTEGER NOT NULL,
    "kind" "BonusKind" NOT NULL,
    "source_key" TEXT,
    "note" TEXT,
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BonusTransaction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BonusTransaction_source_key_key" ON "BonusTransaction"("source_key");
CREATE INDEX "BonusTransaction_student_id_created_at_idx" ON "BonusTransaction"("student_id", "created_at");
CREATE INDEX "BonusTransaction_branch_id_idx" ON "BonusTransaction"("branch_id");

ALTER TABLE "BonusTransaction" ADD CONSTRAINT "BonusTransaction_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
