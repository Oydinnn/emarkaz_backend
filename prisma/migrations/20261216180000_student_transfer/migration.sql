-- Talabani boshqa guruhga o'tkazish: yangi guruhda hisob boshlanadigan oy va paketdan qolgan darslar
ALTER TABLE "StudentGroup" ADD COLUMN "billing_from" TEXT;
ALTER TABLE "StudentGroup" ADD COLUMN "carry_lessons" INTEGER;
