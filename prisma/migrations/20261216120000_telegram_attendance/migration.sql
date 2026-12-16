-- Telegram: guruh chati, dars xabari; yo'qlamada kech kelgan daqiqalar
ALTER TABLE "Group" ADD COLUMN "tg_chat_id" TEXT;
ALTER TABLE "Group" ADD COLUMN "tg_chat_title" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "tg_message_id" INTEGER;
ALTER TABLE "Attendance" ADD COLUMN "late_minutes" INTEGER;
