-- Faqat yangi ustun qo'shiladi (standart 0). Mavjud ma'lumotlar o'zgarmaydi.
-- O'tgan oydagi sababli (S) darslar puli: shu oy to'lovidan ayriladi.
ALTER TABLE "StudentCharge" ADD COLUMN "credit_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
