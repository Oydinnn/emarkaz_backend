-- Faqat yangi ustunlar qo'shiladi. Mavjud ma'lumotlar o'zgarmaydi.

-- Probniy (sinov) dars belgisi
ALTER TABLE "Attendance" ADD COLUMN "is_trial" BOOLEAN NOT NULL DEFAULT false;

-- Chegirma ustoz oyligiga ta'sir qilsa: ustozga qoladigan summa (admin kiritadi)
ALTER TABLE "Discount" ADD COLUMN "teacher_amount" DECIMAL(14,2);
ALTER TABLE "StudentCharge" ADD COLUMN "discount_teacher_amount" DECIMAL(14,2);
