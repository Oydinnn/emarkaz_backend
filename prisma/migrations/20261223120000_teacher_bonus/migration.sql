-- Ustozlar uchun bonus so'm va do'kon

-- Do'kon: mahsulot kimlar uchun (mavjudlari talabalar uchun qoladi)
CREATE TYPE "ShopAudience" AS ENUM ('STUDENT', 'TEACHER', 'ALL');
ALTER TABLE "ShopItem" ADD COLUMN "audience" "ShopAudience" NOT NULL DEFAULT 'STUDENT';

-- Buyurtma talabaniki yoki ustozniki bo'ladi (mavjudlari talabaniki)
ALTER TABLE "ShopOrder" ALTER COLUMN "student_id" DROP NOT NULL;
ALTER TABLE "ShopOrder" ADD COLUMN "teacher_id" INTEGER;
CREATE INDEX "ShopOrder_teacher_id_idx" ON "ShopOrder"("teacher_id");
ALTER TABLE "ShopOrder" ADD CONSTRAINT "ShopOrder_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShopOrder" ADD CONSTRAINT "ShopOrder_owner_check" CHECK (("student_id" IS NULL) <> ("teacher_id" IS NULL));

-- Ustoz bonuslari
CREATE TYPE "TeacherBonusKind" AS ENUM ('THANKS', 'BIRTHDAY', 'MANUAL', 'ATTENDANCE', 'BEST', 'PURCHASE');

CREATE TABLE "TeacherBonus" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "teacher_id" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "kind" "TeacherBonusKind" NOT NULL,
    "source_key" TEXT,
    "note" TEXT,
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherBonus_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TeacherBonus_source_key_key" ON "TeacherBonus"("source_key");
CREATE INDEX "TeacherBonus_teacher_id_created_at_idx" ON "TeacherBonus"("teacher_id", "created_at");
CREATE INDEX "TeacherBonus_branch_id_kind_idx" ON "TeacherBonus"("branch_id", "kind");
ALTER TABLE "TeacherBonus" ADD CONSTRAINT "TeacherBonus_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
