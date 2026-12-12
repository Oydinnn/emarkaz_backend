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
  paid: number;
}

/** Ustozga to'liq stavkaning qancha qismi tegadi (0..1) */
export function salaryShare({ price, discount, affectsSalary, paid }: ChargeNumbers): number {
  if (price <= 0) return 0;
  const due = price - discount;
  // 100% chegirma: markaz qoplasa to'liq, aks holda hech narsa
  if (due <= 0) return affectsSalary ? 0 : 1;
  const paidPart = Math.min(1, paid / due);
  return affectsSalary ? paidPart * (due / price) : paidPart;
}

export function earned(rateType: "FIXED" | "PERCENT", rateValue: number, charge: ChargeNumbers): number {
  const base = rateType === "FIXED" ? rateValue : (charge.price * rateValue) / 100;
  return Math.round(base * salaryShare(charge));
}
