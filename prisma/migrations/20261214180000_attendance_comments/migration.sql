-- Faqat yangi jadval qo'shiladi. Mavjud ma'lumotlar o'zgarmaydi.

CREATE TABLE "AttendanceComment" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "group_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "author_id" INTEGER NOT NULL,
    "author_role" "Role" NOT NULL,
    "author_name" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceComment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AttendanceComment_group_id_date_idx" ON "AttendanceComment"("group_id", "date");
CREATE INDEX "AttendanceComment_branch_id_idx" ON "AttendanceComment"("branch_id");

ALTER TABLE "AttendanceComment" ADD CONSTRAINT "AttendanceComment_group_id_fkey"
    FOREIGN KEY ("group_id") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceComment" ADD CONSTRAINT "AttendanceComment_student_id_fkey"
    FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Izohlar tarix: o'zgartirish va o'chirish taqiqlanadi (guruh/talaba o'chirilsa CASCADE ishlaydi)
CREATE OR REPLACE FUNCTION attendance_comment_no_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AttendanceComment o''zgartirilmaydi';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER attendance_comment_no_update
  BEFORE UPDATE ON "AttendanceComment"
  FOR EACH ROW EXECUTE FUNCTION attendance_comment_no_update();
