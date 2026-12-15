-- Kunlarga qarab boshqa dars vaqti (masalan {"SUNDAY":"15:00"}); NULL = hamma kun start_time da
ALTER TABLE "Group" ADD COLUMN "day_times" JSONB;
