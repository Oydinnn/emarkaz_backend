import { registerDecorator, ValidationOptions } from "class-validator";

export function IsValidBirthDate(
  minAge = 16,
  maxAge = 100,
  options?: ValidationOptions,
) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: "isValidBirthDate",
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown) {
          if (typeof value !== "string") return false;
          if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return false;
          const d = new Date(value);
          if (isNaN(d.getTime())) return false;
          const now = new Date();
          let age = now.getUTCFullYear() - d.getUTCFullYear();
          const m = now.getUTCMonth() - d.getUTCMonth();
          if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age--;
          return d <= now && age >= minAge && age <= maxAge;
        },
        defaultMessage() {
          return `Tug'ilgan sana noto'g'ri: yosh ${minAge} dan ${maxAge} gacha bo'lishi kerak`;
        },
      },
    });
  };
}