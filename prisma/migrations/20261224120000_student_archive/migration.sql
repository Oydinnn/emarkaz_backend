-- Talaba arxivi: sana, sabab va kim arxivlagani
ALTER TABLE "Student" ADD COLUMN "archived_at" TIMESTAMP(3);
ALTER TABLE "Student" ADD COLUMN "archived_reason" TEXT;
ALTER TABLE "Student" ADD COLUMN "archived_by" INTEGER;
