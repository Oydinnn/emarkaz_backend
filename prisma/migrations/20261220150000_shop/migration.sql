-- Do'kon: mahsulotlar va buyurtmalar (bonus so'mga)
ALTER TYPE "BonusKind" ADD VALUE 'PURCHASE';

CREATE TYPE "ShopOrderStatus" AS ENUM ('PENDING', 'DELIVERED', 'CANCELLED');

CREATE TABLE "ShopItem" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "photo" TEXT,
    "price" INTEGER NOT NULL,
    "stock" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "update_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ShopOrder" (
    "id" SERIAL NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "item_id" INTEGER NOT NULL,
    "price" INTEGER NOT NULL,
    "status" "ShopOrderStatus" NOT NULL DEFAULT 'PENDING',
    "cancel_reason" TEXT,
    "cancelled_by" TEXT,
    "handled_by" INTEGER,
    "handled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopOrder_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ShopItem_branch_id_idx" ON "ShopItem"("branch_id");
CREATE INDEX "ShopOrder_branch_id_status_idx" ON "ShopOrder"("branch_id", "status");
CREATE INDEX "ShopOrder_student_id_idx" ON "ShopOrder"("student_id");

ALTER TABLE "ShopOrder" ADD CONSTRAINT "ShopOrder_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "ShopItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShopOrder" ADD CONSTRAINT "ShopOrder_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
