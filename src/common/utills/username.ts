import { applyDecorators, ConflictException } from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";
import { PrismaClient } from "@prisma/client";
import { Transform } from "class-transformer";
import { IsString, Matches } from "class-validator";

export const USERNAME_REGEX = /^[a-z0-9._]{3,30}$/;

export function normalizeUsername(value: string): string {
  return String(value ?? "").trim().toLowerCase();
}

/** DTO uchun: kichik lotin harf, raqam, _ va . (3-30 belgi) */
export function UsernameField() {
  return applyDecorators(
    ApiProperty({ example: "ali_valiyev" }),
    Transform(({ value }) => (typeof value === "string" ? normalizeUsername(value) : value)),
    IsString(),
    Matches(USERNAME_REGEX, {
      message: "Login 3-30 ta belgi bo'lishi kerak: kichik lotin harf, raqam, _ va .",
    }),
  );
}

/** Login butun tizimda (admin, o'qituvchi, talaba) unikal. `self` o'zini tahrirlayotganda. */
export async function assertUsernameFree(
  raw: PrismaClient,
  username: string,
  self?: { kind: "user" | "teacher" | "student"; id: number },
) {
  const [u, t, s] = await Promise.all([
    raw.user.findFirst({ where: { username }, select: { id: true } }),
    raw.teacher.findFirst({ where: { username }, select: { id: true } }),
    raw.student.findFirst({ where: { username }, select: { id: true } }),
  ]);
  const taken =
    (u && !(self?.kind === "user" && self.id === u.id)) ||
    (t && !(self?.kind === "teacher" && self.id === t.id)) ||
    (s && !(self?.kind === "student" && self.id === s.id));
  if (taken) throw new ConflictException("Bu login band, boshqasini tanlang");
}