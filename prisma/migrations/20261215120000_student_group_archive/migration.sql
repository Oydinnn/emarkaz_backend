-- Guruhdan chiqarilgan talaba o'chirilmaydi, arxivlanadi
ALTER TABLE "StudentGroup" ADD COLUMN "left_at" TIMESTAMP(3);
ALTER TABLE "StudentGroup" ADD COLUMN "left_reason" TEXT;
