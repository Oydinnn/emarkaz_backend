/** Bonus so'm qoidalari — miqdorlarni shu yerda o'zgartiring */
export const BONUS_START = "2026-12-01"; // shu kundan boshlab hisoblanadi

export const BONUS = {
  PRESENT: 100, // darsga vaqtida keldi (qo'shimcha dars ham)
  LATE: 50, // darsga keldi, lekin kech qoldi
  STREAK: { 5: 200, 10: 500, 20: 1000 } as Record<number, number>,
  STREAK_EVERY_AFTER_20: 1000, // 20 dan keyin har 20 ta darsda (40, 60, ...)
  MONTH_PERFECT: 500, // oyda birorta dars qoldirmagan
  MONTH_PUNCTUAL: 300, // oyda hech kech qolmagan
  TEACHER_MAX: 100, // ustoz bir martada beradigan eng ko'p bonus (kuniga 1 marta, faqat o'z guruhida)
  EXAM_90: 300, // imtihondan 90 va undan yuqori ball
  EXAM_75: 150, // imtihondan 75-89 ball
};

/** Imtihon balli uchun bonus (100 ballik shkalaga keltiriladi) */
export function examReward(score: number, max = 100): number {
  const p = (score / max) * 100;
  if (p >= 90) return BONUS.EXAM_90;
  if (p >= 75) return BONUS.EXAM_75;
  return 0;
}

/** n ta ketma-ket darsda beriladigan bonus (0 — yo'q) */
export function streakReward(n: number): number {
  if (BONUS.STREAK[n]) return BONUS.STREAK[n];
  if (n > 20 && n % 20 === 0) return BONUS.STREAK_EVERY_AFTER_20;
  return 0;
}

/** Talabaga ko'rsatiladigan qoidalar */
export const BONUS_RULES = [
  { text: "Darsga vaqtida keldingiz", amount: BONUS.PRESENT },
  { text: "Darsga keldingiz, lekin kech qoldingiz", amount: BONUS.LATE },
  { text: "Qo'shimcha darsga keldingiz", amount: BONUS.PRESENT },
  { text: "🔥 5 ta dars ketma-ket", amount: BONUS.STREAK[5] },
  { text: "🔥 10 ta dars ketma-ket", amount: BONUS.STREAK[10] },
  { text: "🔥 20 ta dars ketma-ket (keyin har 20 tada)", amount: BONUS.STREAK[20] },
  { text: "Oyda birorta ham dars qoldirmadingiz", amount: BONUS.MONTH_PERFECT },
  { text: "Oyda hech qachon kech qolmadingiz", amount: BONUS.MONTH_PUNCTUAL },
  { text: "Imtihondan 90+ ball oldingiz", amount: BONUS.EXAM_90 },
  { text: "Imtihondan 75–89 ball oldingiz", amount: BONUS.EXAM_75 },
  { text: "📝 Uy ishi qabul qilindi (60+): olgan balingizcha, masalan 80 ball → 80", amount: 100, amount_text: "+60…100" },
];
