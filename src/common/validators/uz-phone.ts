import { applyDecorators } from "@nestjs/common";
import { Transform } from "class-transformer";
import { Matches } from "class-validator";

/** Faqat O'zbekiston raqamlari: +998 va 9 ta raqam (barcha operatorlar: 33, 20, 77, 50, 90, 99, ...) */
export const UZ_PHONE_RE = /^\+998\d{9}$/;

/**
 * "33 096 65 58" -> "+998330966558", "998330966558" -> "+998330966558".
 * Bo'sh joy, tire va qavslar olib tashlanadi. Boshqa qiymatlar o'zgarmaydi (keyin tekshiruvda rad etiladi).
 */
export function normalizeUzPhone(value: unknown) {
  if (typeof value !== "string") return value;
  let v = value.replace(/[\s\-()]/g, "");
  if (/^\d{9}$/.test(v)) v = `+998${v}`;
  else if (/^998\d{9}$/.test(v)) v = `+${v}`;
  return v;
}

/** Telefon maydoni uchun: avval tartibga keltiradi, keyin +998XXXXXXXXX ekanini tekshiradi */
export function IsUzPhone(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) => normalizeUzPhone(value)),
    Matches(UZ_PHONE_RE, { message: "Telefon raqam +998XXXXXXXXX ko'rinishida bo'lishi kerak" }),
  );
}
