-- Bir guruhda bir kunga bitta dars va bir darsda bir o'quvchiga bitta yo'qlama:
-- endi bazaning o'zi kafolatlaydi (avval faqat dastur kodi tekshirardi).
--
-- DIQQAT: bir guruhda ikki dars bir Toshkent kuniga tushsa (yoki bir darsda bir o'quvchiga
-- ikki yo'qlama bo'lsa), UNIQUE INDEX yaratilmaydi va migratsiya to'xtaydi.
-- Avval dublikatlarni qo'lda hal qiling.

-- AlterTable: avval NULL ruxsat bilan qo'shamiz
ALTER TABLE "Lesson" ADD COLUMN "lesson_date" DATE;

-- created_at zonasiz timestamp, UTC da saqlangan: UTC deb olib, Toshkent kuniga o'tkazamiz
UPDATE "Lesson"
SET "lesson_date" = ("created_at" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Tashkent')::date;

ALTER TABLE "Lesson" ALTER COLUMN "lesson_date" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Lesson_group_id_lesson_date_key" ON "Lesson"("group_id", "lesson_date");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_lesson_id_student_id_key" ON "Attendance"("lesson_id", "student_id");
