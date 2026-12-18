-- Oylik kurslarda qo'shimcha (bepul) darslar
ALTER TABLE "Course" ADD COLUMN "allow_extra_lessons" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Lesson" ADD COLUMN "is_extra" BOOLEAN NOT NULL DEFAULT false;
