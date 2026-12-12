import { AsyncLocalStorage } from "async_hooks";
import { BadRequestException } from "@nestjs/common";

/**
 * none   - kontekst o'rnatilmagan (guard hali ishlamagan)
 * all    - SUPERADMIN, filial tanlanmagan: hamma filialni ko'radi
 * branch - bitta filial doirasida ishlaydi
 */
export type TenantStore =
  | { mode: "none" }
  | { mode: "all" }
  | { mode: "branch"; branchId: number };

export interface TenantContext {
  tenant: TenantStore;
  /** So'rov yuborgan hisob (AuthGuard to'ldiradi) */
  actor?: { id: number; role: string };
}

export const tenantStorage = new AsyncLocalStorage<TenantContext>();

export function getTenant(): TenantStore {
  return tenantStorage.getStore()?.tenant ?? { mode: "none" };
}

export function setTenant(tenant: TenantStore): void {
  const store = tenantStorage.getStore();
  if (!store) {
    throw new Error("Tenant konteksti yo'q: main.ts dagi middleware ishlamagan");
  }
  store.tenant = tenant;
}

/**
 * Joriy filial ID si (yaratishda branch_id sifatida ishlatiladi).
 * SUPERADMIN filial tanlamagan bo'lsa, tushunarli xato qaytaradi.
 */
export function currentBranchId(): number {
  const tenant = getTenant();
  if (tenant.mode === "branch") return tenant.branchId;
  throw new BadRequestException("Avval filialni tanlang (x-branch-id sarlavhasi kerak)");
}

export function setActor(actor: { id: number; role: string }): void {
  const store = tenantStorage.getStore();
  if (store) store.actor = actor;
}

/** "Kim yaratgan" ustuni uchun: faqat admin hisoblari */
export function currentUserId(): number | null {
  const actor = tenantStorage.getStore()?.actor;
  return actor && (actor.role === "ADMIN" || actor.role === "SUPERADMIN") ? actor.id : null;
}
