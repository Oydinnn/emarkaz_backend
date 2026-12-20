import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { ShopItemDto } from "./dto/shop.dto";

type Actor = { id: number; role: string };
type Tx = Prisma.TransactionClient;

const ITEM_SELECT = {
  id: true, name: true, description: true, photo: true, price: true, stock: true, is_active: true,
} as const;

@Injectable()
export class ShopService {
  constructor(private prisma: PrismaService) {}

  private db() {
    return this.prisma.$raw();
  }

  private async balance(tx: Tx, studentId: number) {
    const agg = await tx.bonusTransaction.aggregate({ where: { student_id: studentId }, _sum: { amount: true } });
    return agg._sum.amount ?? 0;
  }

  private async audit(tx: Tx, branchId: number, actor: Actor, action: string, entity: string, id: number, after?: object) {
    await tx.auditLog.create({
      data: {
        branch_id: branchId, actor_id: actor.id, actor_role: actor.role, action, entity, entity_id: id,
        after: after ? JSON.parse(JSON.stringify(after)) : undefined,
      },
    });
  }

  private async studentBranch(studentId: number) {
    const s = await this.db().student.findUnique({ where: { id: studentId }, select: { branch_id: true } });
    if (!s) throw new NotFoundException("Talaba topilmadi");
    return s.branch_id;
  }

  // ───────── Talaba ─────────

  async itemsForStudent(studentId: number) {
    const branchId = await this.studentBranch(studentId);
    const items = await this.db().shopItem.findMany({
      where: { branch_id: branchId, is_active: true },
      select: ITEM_SELECT,
      orderBy: [{ price: "asc" }, { id: "asc" }],
    });
    return { success: true, data: items };
  }

  async myOrders(studentId: number) {
    const orders = await this.db().shopOrder.findMany({
      where: { student_id: studentId },
      orderBy: { id: "desc" },
      take: 100,
      select: {
        id: true, price: true, status: true, cancel_reason: true, cancelled_by: true, created_at: true, handled_at: true,
        item: { select: { id: true, name: true, photo: true } },
      },
    });
    return { success: true, data: orders };
  }

  /** Sotib olish: bonus darhol ayriladi, mahsulot soni kamayadi. Bir vaqtdagi so'rovlar navbat bilan */
  async order(studentId: number, itemId: number, actor: Actor) {
    const branchId = await this.studentBranch(studentId);
    return this.db().$transaction(async (tx) => {
      // Talaba va mahsulot qatorlarini qulflaymiz: balans va soni ikki marta sarflanmasin
      await tx.$queryRaw`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "ShopItem" WHERE id = ${itemId} FOR UPDATE`;
      const item = await tx.shopItem.findFirst({ where: { id: itemId, branch_id: branchId, is_active: true } });
      if (!item) throw new NotFoundException("Mahsulot topilmadi yoki sotuvda emas");
      if (item.stock !== null && item.stock <= 0) throw new BadRequestException("Bu mahsulot tugagan");
      const bal = await this.balance(tx, studentId);
      if (bal < item.price) {
        throw new BadRequestException(`Bonus yetmaydi: yana ${item.price - bal} bonus so'm kerak`);
      }
      const order = await tx.shopOrder.create({
        data: { branch_id: branchId, student_id: studentId, item_id: item.id, price: item.price },
      });
      if (item.stock !== null) {
        await tx.shopItem.update({ where: { id: item.id }, data: { stock: { decrement: 1 } } });
      }
      await tx.bonusTransaction.create({
        data: {
          branch_id: branchId, student_id: studentId, amount: -item.price, kind: "PURCHASE",
          source_key: `order:${order.id}`, note: `Xarid: ${item.name}`, created_by: actor.id,
        },
      });
      await this.audit(tx, branchId, actor, "shop.order", "ShopOrder", order.id, { item: item.name, price: item.price });
      return {
        success: true,
        message: `"${item.name}" buyurtma qilindi. Admin sizga topshiradi.`,
        balance: bal - item.price,
      };
    });
  }

  /** Bekor qilish: bonus va mahsulot soni qaytadi. Faqat kutilayotgan buyurtma */
  private async cancel(tx: Tx, orderId: number, reason: string, actor: Actor, where: Prisma.ShopOrderWhereInput) {
    await tx.$queryRaw`SELECT id FROM "ShopOrder" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.shopOrder.findFirst({ where: { id: orderId, ...where }, include: { item: true } });
    if (!order) throw new NotFoundException("Buyurtma topilmadi");
    if (order.status !== "PENDING") throw new BadRequestException("Faqat kutilayotgan buyurtmani bekor qilish mumkin");
    await tx.shopOrder.update({
      where: { id: order.id },
      data: {
        status: "CANCELLED", cancel_reason: reason, cancelled_by: actor.role,
        handled_by: actor.id, handled_at: new Date(),
      },
    });
    if (order.item.stock !== null) {
      await tx.shopItem.update({ where: { id: order.item_id }, data: { stock: { increment: 1 } } });
    }
    await tx.bonusTransaction.create({
      data: {
        branch_id: order.branch_id, student_id: order.student_id, amount: order.price, kind: "PURCHASE",
        source_key: `order-refund:${order.id}`, note: `Qaytarildi: ${order.item.name} (bekor qilindi)`,
        created_by: actor.id,
      },
    });
    await this.audit(tx, order.branch_id, actor, "shop.cancel", "ShopOrder", order.id, { reason });
    return order;
  }

  async cancelMine(studentId: number, orderId: number, actor: Actor) {
    return this.db().$transaction(async (tx) => {
      await this.cancel(tx, orderId, "Talaba o'zi bekor qildi", actor, { student_id: studentId });
      return { success: true, message: "Buyurtma bekor qilindi, bonus qaytarildi" };
    });
  }

  // ───────── Admin ─────────

  async adminItems() {
    const branchId = currentBranchId();
    const items = await this.db().shopItem.findMany({
      where: { branch_id: branchId },
      select: { ...ITEM_SELECT, _count: { select: { orders: { where: { status: { not: "CANCELLED" } } } } } },
      orderBy: [{ is_active: "desc" }, { id: "desc" }],
    });
    return { success: true, data: items.map(({ _count, ...i }) => ({ ...i, sold: _count.orders })) };
  }

  async createItem(dto: ShopItemDto, photo: string | undefined, actor: Actor) {
    const branchId = currentBranchId();
    return this.db().$transaction(async (tx) => {
      const item = await tx.shopItem.create({
        data: {
          branch_id: branchId, name: dto.name.trim(), description: dto.description?.trim() || null,
          price: dto.price, stock: dto.stock ?? null, is_active: dto.is_active ?? true, photo: photo ?? null,
        },
      });
      await this.audit(tx, branchId, actor, "shop.item.create", "ShopItem", item.id, item);
      return { success: true, message: "Mahsulot qo'shildi", data: item };
    });
  }

  async updateItem(id: number, dto: Partial<ShopItemDto>, photo: string | undefined, actor: Actor) {
    const branchId = currentBranchId();
    return this.db().$transaction(async (tx) => {
      const old = await tx.shopItem.findFirst({ where: { id, branch_id: branchId } });
      if (!old) throw new NotFoundException("Mahsulot topilmadi");
      const item = await tx.shopItem.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.price !== undefined ? { price: dto.price } : {}),
          ...(dto.stock !== undefined ? { stock: dto.stock } : {}),
          ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
          ...(photo ? { photo } : {}),
        },
      });
      await this.audit(tx, branchId, actor, "shop.item.update", "ShopItem", id, { before: old, after: item });
      return { success: true, message: "Mahsulot saqlandi", data: item };
    });
  }

  async adminOrders(status?: string) {
    const branchId = currentBranchId();
    const where: Prisma.ShopOrderWhereInput = { branch_id: branchId };
    if (status === "PENDING" || status === "DELIVERED" || status === "CANCELLED") where.status = status;
    const orders = await this.db().shopOrder.findMany({
      where,
      orderBy: [{ status: "asc" }, { id: "desc" }],
      take: 300,
      select: {
        id: true, price: true, status: true, cancel_reason: true, cancelled_by: true, created_at: true, handled_at: true,
        item: { select: { id: true, name: true, photo: true } },
        student: { select: { id: true, full_name: true, phone: true } },
      },
    });
    const pending = await this.db().shopOrder.count({ where: { branch_id: branchId, status: "PENDING" } });
    return { success: true, data: orders, pending };
  }

  async pendingCount() {
    const branchId = currentBranchId();
    const pending = await this.db().shopOrder.count({ where: { branch_id: branchId, status: "PENDING" } });
    return { success: true, pending };
  }

  async deliver(orderId: number, actor: Actor) {
    const branchId = currentBranchId();
    return this.db().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ShopOrder" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.shopOrder.findFirst({ where: { id: orderId, branch_id: branchId } });
      if (!order) throw new NotFoundException("Buyurtma topilmadi");
      if (order.status !== "PENDING") throw new BadRequestException("Bu buyurtma allaqachon yopilgan");
      await tx.shopOrder.update({
        where: { id: orderId },
        data: { status: "DELIVERED", handled_by: actor.id, handled_at: new Date() },
      });
      await this.audit(tx, branchId, actor, "shop.deliver", "ShopOrder", orderId);
      return { success: true, message: "Berildi deb belgilandi" };
    });
  }

  async adminCancel(orderId: number, reason: string, actor: Actor) {
    const branchId = currentBranchId();
    return this.db().$transaction(async (tx) => {
      await this.cancel(tx, orderId, reason.trim(), actor, { branch_id: branchId });
      return { success: true, message: "Buyurtma bekor qilindi, bonus qaytarildi" };
    });
  }

}
