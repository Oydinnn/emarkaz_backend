/** Pul hisob-kitobi (so'm). Bazadan mustaqil sof funksiyalar. */

export function discountAmount(price: number, type: "AMOUNT" | "PERCENT", value: number): number {
  const raw = type === "PERCENT" ? Math.round((price * value) / 100) : value;
  return Math.min(Math.max(raw, 0), price);
}

export interface ChargeNumbers {
  price: number;
  discount: number;
  /** true: chegirma ustoz oyligidan ham ushlanadi. false: zararni markaz ko'taradi */
  affectsSalary: boolean;
  /** Admin kiritgan: shu talaba uchun ustozga qoladigan to'liq summa (stavka o'rniga) */
  teacherAmount?: number | null;
}

export interface LessonNumbers {
  /** Talaba kelgan (isPresent=true) darslar soni */
  attended: number;
  /** Shu oyda guruh jadvali bo'yicha dars kunlari soni */
  planned: number;
}

/** Chegirmadan keyin ustozga to'liq stavkaning qancha qismi tegadi (0..1). To'lovga qaralmaydi. */
export function discountShare({ price, discount, affectsSalary }: ChargeNumbers): number {
  if (price <= 0) return 0;
  if (!affectsSalary) return 1; // markaz qoplaydi
  const due = price - discount;
  return due <= 0 ? 0 : due / price;
}

/** Kelgan darslar ulushi (0..1). Rejadan ko'p kelsa ham 1 dan oshmaydi. */
export function attendanceShare({ attended, planned }: LessonNumbers): number {
  if (planned <= 0 || attended <= 0) return 0;
  return Math.min(1, attended / planned);
}

/**
 * Ustoz haqi = to'liq stavka × chegirma ulushi × (kelgan darslar ÷ oydagi dars kunlari).
 * Talaba hamma darsga kelsa, ustoz to'liq stavkani oladi.
 */
export function earned(
  rateType: "FIXED" | "PERCENT", rateValue: number, charge: ChargeNumbers, lessons: LessonNumbers,
): number {
  if (charge.teacherAmount != null) {
    return Math.round(charge.teacherAmount * attendanceShare(lessons));
  }
  const base = rateType === "FIXED" ? rateValue : (charge.price * rateValue) / 100;
  return Math.round(base * discountShare(charge) * attendanceShare(lessons));
}

const WEEKDAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

/** Oy chegaralari: "YYYY-MM" -> birinchi va oxirgi kun ("YYYY-MM-DD") */
export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(days).padStart(2, "0")}`, days };
}

/**
 * Shu oyda guruh jadvali (week_day) bo'yicha nechta dars kuni bor.
 * startIso dan oldingi kunlar va bekor qilingan kunlar sanalmaydi
 * (oydagi jami darslar uchun startIso = oyning 1-kuni beriladi).
 */
export function plannedLessonCount(
  month: string, weekDays: string[], startIso: string, cancelled: Set<string> = new Set(),
): number {
  const b = monthBounds(month);
  let count = 0;
  for (let d = 1; d <= b.days; d++) {
    const iso = `${month}-${String(d).padStart(2, "0")}`;
    const weekday = WEEKDAYS[new Date(`${iso}T00:00:00.000Z`).getUTCDay()];
    if (weekDays.includes(weekday) && iso >= startIso && !cancelled.has(iso)) count++;
  }
  return count;
}
