-- Ota-ona Telegrami va ikkinchi ota-ona
ALTER TABLE "Student" ADD COLUMN "parent_telegram" TEXT;
ALTER TABLE "Student" ADD COLUMN "parent2_full_name" TEXT;
ALTER TABLE "Student" ADD COLUMN "parent2_phone" TEXT;
ALTER TABLE "Student" ADD COLUMN "parent2_relation" TEXT;
ALTER TABLE "Student" ADD COLUMN "parent2_telegram" TEXT;

-- Bot orqali bog'langan kontaktlar
CREATE TYPE "TgContactRole" AS ENUM ('STUDENT', 'PARENT', 'PARENT2');

CREATE TABLE "TgContact" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "role" "TgContactRole" NOT NULL,
    "chat_id" TEXT NOT NULL,
    "tg_username" TEXT,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TgContact_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TgContact_student_id_role_key" ON "TgContact"("student_id", "role");
CREATE INDEX "TgContact_branch_id_idx" ON "TgContact"("branch_id");
CREATE INDEX "TgContact_chat_id_idx" ON "TgContact"("chat_id");
ALTER TABLE "TgContact" ADD CONSTRAINT "TgContact_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Bot qo'shilgan guruh chatlari
CREATE TABLE "TgChat" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "update_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TgChat_pkey" PRIMARY KEY ("id")
);

-- Yuborilgan xabarlar jurnali
CREATE TABLE "TgNotification" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TgNotification_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TgNotification_branch_id_idx" ON "TgNotification"("branch_id");
CREATE INDEX "TgNotification_student_id_kind_key_idx" ON "TgNotification"("student_id", "kind", "key");
