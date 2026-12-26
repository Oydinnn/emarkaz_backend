import { timeForDay, tashkentNow } from "src/common/utils/lesson-time";

/** Eski (muddati saqlanmagan) vazifalar uchun: berilgan vaqt + 48 soat (o'quvchilarga shunday ko'rsatilgan edi) */
export const LEGACY_HOURS = 48;
/** Ustoz tanlamasa: 24 soat */
export const DEFAULT_HOURS = 24;
const HOUR = 3600_000;

export function effectiveDeadline(hw: { deadline?: Date | null; created_at: Date }): Date {
  return hw.deadline ?? new Date(hw.created_at.getTime() + LEGACY_HOURS * HOUR);
}

/** Javob muddatdan necha daqiqa kech yuborilgan (0 — o'z vaqtida; 1 soniya kech ham 1 daqiqa) */
export function lateMinutes(sentAt: Date, deadline: Date): number {
  const diff = sentAt.getTime() - deadline.getTime();
  return diff > 0 ? Math.ceil(diff / 60_000) : 0;
}

/** Kechikkan javob uchun jarima: 10% (kechikish qancha bo'lishidan qat'i nazar) */
export const LATE_PENALTY_PERCENT = 10;
export function penalizedGrade(raw: number, lateMin: number): number {
  return lateMin > 0 ? Math.round((raw * (100 - LATE_PENALTY_PERCENT)) / 100) : raw;
}

const DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

/**
 * Keyingi dars boshlanishi (Toshkent vaqti): bugundan boshlab 14 kun ichida guruh kunlaridan birinchisi,
 * bugungi dars bo'lsa — faqat hali boshlanmagan bo'lsa. Topilmasa null.
 */
export function nextLessonStart(
  group: { week_day: string[]; start_time: string; day_times?: any },
  cancelledIsos: Set<string> = new Set(),
  now = new Date(),
): Date | null {
  const t = tashkentNow(now);
  const base = new Date(`${t.dateKey}T00:00:00Z`);
  for (let i = 0; i < 14; i++) {
    const d = new Date(base.getTime() + i * 24 * HOUR);
    const iso = d.toISOString().slice(0, 10);
    const day = DAYS[d.getUTCDay()];
    if (!group.week_day.includes(day) || cancelledIsos.has(iso)) continue;
    const time = timeForDay(group, day);
    if (!/^\d{1,2}:\d{2}$/.test(time ?? "")) continue;
    const [h, m] = time.split(":").map(Number);
    if (i === 0 && h * 60 + m <= t.minutes) continue;
    return new Date(`${iso}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:00`);
  }
  return null;
}

/** Uyga vazifa matni HTML bo'lishi mumkin (muharrirdan): qisqa oddiy matn (xabarlar, ro'yxatlar uchun) */
export function plainText(html: string, max = 80): string {
  const t = String(html || "")
    .replace(/<(br|\/p|\/li|\/h[12]|\/pre|\/blockquote)\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
