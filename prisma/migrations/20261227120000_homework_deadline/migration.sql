-- Uyga vazifa muddati (ustoz tanlaydi). Eski vazifalarda NULL: muddat = berilgan vaqt + 48 soat
ALTER TABLE "Homework" ADD COLUMN "deadline" TIMESTAMP(3);

-- Kechikkan javob: ustoz qo'ygan asl baho va kechikish (daqiqa). grade = asl baho − 10% (kechikkan bo'lsa)
ALTER TABLE "HomeworkResult" ADD COLUMN "raw_grade" INTEGER;
ALTER TABLE "HomeworkResult" ADD COLUMN "late_minutes" INTEGER NOT NULL DEFAULT 0;

-- Uy ishi bonusi: qabul qilingan (60+) uy ishi uchun olingan ball = bonus so'm
ALTER TYPE "BonusKind" ADD VALUE IF NOT EXISTS 'HOMEWORK';
