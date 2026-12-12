/** Prisma unique cheklov xatosi (P2002) */
export function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
}

/**
 * Bir vaqtda kelgan ikki so'rov bir xil yozuvni yaratmoqchi bo'lsa, ikkinchisi P2002 oladi.
 * Qayta urinishda "mavjud yozuvni topib yangilash" yo'li ishlaydi.
 */
export async function retryOnUniqueViolation<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!isUniqueViolation(e) || i >= attempts) throw e;
    }
  }
}
