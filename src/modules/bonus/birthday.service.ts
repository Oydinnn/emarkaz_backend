import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import { currentBranchId } from "src/common/tenant/tenant.context";
import { TelegramService, tgEscape } from "src/common/telegram/telegram.service";
import { tashkentDateKey } from "src/common/utils/lesson-time";
import { TEACHER_BONUS } from "./teacher-bonus.service";

/** Tug'ilgan kun sovg'asi (talabaga, yiliga 1 marta) */
export const BIRTHDAY_BONUS = 200;

const SIGN = "— 770 o'quv markazi jamoasi";

/** Talabalar uchun tabriklar (kun bo'yicha almashadi). {names} — ism(lar) */
const STUDENT_WISHES = [
  "Hurmatli {names}, tug'ilgan kuningiz bilan chin qalbimizdan tabriklaymiz! 🎉\nBilim yo'lingizda omad, sog'lik va katta yutuqlar tilaymiz! 🌟",
  "Bugun {names} tug'ilgan kunini nishonlamoqda! 🥳\nYangi yoshingiz yangi marralar, quvonch va muvaffaqiyatlarga boy bo'lsin! 🚀",
  "{names}, tug'ilgan kuningiz muborak! 🎈\nOrzularingiz ushalsin, har bir darsingiz sizni maqsadingizga yaqinlashtirsin! 📚",
  "Diqqat, guruh! 📣 Bugun {names}ning bayrami! 🎂\nSizga sog'lik, baxt va bilim cho'qqilarini zabt etishni tilaymiz! 🏔",
  "{names}, sizni tug'ilgan kuningiz bilan tabriklaymiz! 💐\nHayotingiz shirin, kunlaringiz yorug', yutuqlaringiz katta bo'lsin! ✨",
  "Tabriklaymiz! 🎉 Bugun {names} bir yosh ulg'aydi!\nIzlanishdan to'xtamang — biz siz bilan faxrlanamiz! 💪",
];

/** Ustozlar uchun tabriklar */
const TEACHER_WISHES = [
  "Bugun ustozimiz {names}ning tug'ilgan kuni! 💐\nBilim va mehringiz uchun rahmat! Sizga sog'lik, baxt va shogirdlaringiz yutuqlarini tilaymiz 🌷",
  "Hurmatli ustoz {names}, tug'ilgan kuningiz muborak! 🎉\nSabr-toqatingiz va fidoyiligingiz uchun minnatdormiz. Omad va quvonch hamroh bo'lsin! ✨",
  "Aziz ustozimiz {names}! 🎂\nSiz bergan bilim — eng qimmat sovg'a. Tug'ilgan kuningiz bilan tabriklaymiz! 💙",
];

const joinNames = (names: string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} va ${names[names.length - 1]}`;

/** Tug'ilgan sananing "OO-KK" qismi (sana yarim tunda saqlanadi — UTC bo'yicha olinadi) */
const md = (d: Date) => d.toISOString().slice(5, 10);

@Injectable()
export class BirthdayService {
  private readonly logger = new Logger(BirthdayService.name);
  constructor(private prisma: PrismaService, private tg: TelegramService) {}

  private db() {
    return this.prisma.$raw();
  }

  /** Bugun tabriklanadiganmi: 1-yanvar (to'ldirish uchun yozilgan sana) o'tkaziladi; 29-fevral — kabisa bo'lmasa 28-fevral */
  private isToday(birth: Date | null, todayKey: string) {
    if (!birth) return false;
    const b = md(birth);
    if (b === "01-01") return false;
    const t = todayKey.slice(5);
    if (b === t) return true;
    const y = Number(todayKey.slice(0, 4));
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return b === "02-29" && !leap && t === "02-28";
  }

  /** Har kuni 09:00 dan keyin: bonus va guruhlarga tabrik (har biri bir marta) */
  async run() {
    const db = this.db();
    const today = tashkentDateKey(new Date());
    const year = today.slice(0, 4);

    const students = (
      await db.student.findMany({
        where: { status: "active", studentGroups: { some: { status: "active" } } },
        select: { id: true, full_name: true, birth_date: true, branch_id: true },
      })
    ).filter((s) => this.isToday(s.birth_date, today));
    const teachers = (
      await db.teacher.findMany({
        where: { status: "active", birth_date: { not: null } },
        select: { id: true, full_name: true, birth_date: true },
      })
    ).filter((t) => this.isToday(t.birth_date, today));
    if (!students.length && !teachers.length) return { bonus: 0, sent: 0 };

    // 1) Talabalarga +200 bonus so'm (yiliga bir marta)
    let bonus = 0;
    for (const s of students) {
      const key = `bday:${s.id}:${year}`;
      const exists = await db.bonusTransaction.findUnique({ where: { source_key: key }, select: { id: true } });
      if (exists) continue;
      await db.bonusTransaction.create({
        data: {
          branch_id: s.branch_id, student_id: s.id, amount: BIRTHDAY_BONUS, kind: "MANUAL",
          source_key: key, note: "🎂 Tug'ilgan kun sovg'asi",
        },
      });
      bonus++;
    }
    // Ustozlarga +500 bonus so'm (yiliga bir marta)
    for (const t of teachers) {
      const key = `tbday:${t.id}:${year}`;
      if (await db.teacherBonus.findUnique({ where: { source_key: key }, select: { id: true } })) continue;
      const tb = await db.teacher.findUnique({ where: { id: t.id }, select: { branch_id: true } });
      if (!tb) continue;
      await db.teacherBonus.create({
        data: {
          branch_id: tb.branch_id, teacher_id: t.id, amount: TEACHER_BONUS.BIRTHDAY, kind: "BIRTHDAY",
          source_key: key, note: "🎂 Tug'ilgan kun sovg'asi",
        },
      });
      bonus++;
    }

    // 2) Guruhlarga tabrik
    if (!this.tg.enabled || process.env.BIRTHDAY_ANNOUNCE === "false") return { bonus, sent: 0 };
    const sIds = students.map((s) => s.id);
    const tIds = teachers.map((t) => t.id);
    const groups = await db.group.findMany({
      where: {
        status: "active", tg_chat_id: { not: null },
        OR: [
          { studentGroups: { some: { status: "active", student_id: { in: sIds } } } },
          { groupTeachers: { some: { status: "active", teacher_id: { in: tIds } } } },
        ],
      },
      select: {
        id: true, branch_id: true, tg_chat_id: true,
        studentGroups: { where: { status: "active", student_id: { in: sIds } }, select: { student_id: true } },
        groupTeachers: { where: { status: "active", teacher_id: { in: tIds } }, select: { teacher_id: true } },
      },
    });
    const sName = new Map(students.map((s) => [s.id, s.full_name]));
    const tName = new Map(teachers.map((t) => [t.id, t.full_name]));
    const dayIdx = Math.floor(new Date(`${today}T00:00:00Z`).getTime() / 86_400_000);

    let sent = 0;
    for (const g of groups) {
      const key = `bday:${g.id}:${today}`;
      if (await db.tgNotification.findFirst({ where: { kind: "birthday", key, ok: true } })) continue;
      if ((await db.tgNotification.count({ where: { kind: "birthday", key, ok: false } })) >= 3) continue;

      const st = [...new Set(g.studentGroups.map((x) => x.student_id))].map((id) => `<b>${tgEscape(sName.get(id) ?? "")}</b>`);
      const te = [...new Set(g.groupTeachers.map((x) => x.teacher_id))].map((id) => `<b>${tgEscape(tName.get(id) ?? "")}</b>`);
      const parts: string[] = ["🎂 <b>Bugun tug'ilgan kun!</b>"];
      if (te.length) parts.push(TEACHER_WISHES[(dayIdx + g.id) % TEACHER_WISHES.length].replace("{names}", joinNames(te)));
      if (st.length) {
        parts.push(STUDENT_WISHES[(dayIdx + g.id) % STUDENT_WISHES.length].replace("{names}", joinNames(st)));
        parts.push(`🎁 Sovg'a: ${st.length > 1 ? "har biringizga " : ""}+${BIRTHDAY_BONUS} bonus so'm!`);
      }
      parts.push(`<i>${SIGN}</i>`);
      const html = parts.join("\n\n");
      const first = g.studentGroups[0]?.student_id ?? 0;
      try {
        await this.tg.sendMessage(g.tg_chat_id!, html);
        await db.tgNotification.create({
          data: { branch_id: g.branch_id, student_id: first, kind: "birthday", key, chat_id: g.tg_chat_id!, ok: true },
        });
        sent++;
      } catch (e: any) {
        this.logger.warn(`Tug'ilgan kun tabrigi yuborilmadi (guruh ${g.id}): ${e?.message ?? e}`);
        await db.tgNotification.create({
          data: {
            branch_id: g.branch_id, student_id: first, kind: "birthday", key, chat_id: g.tg_chat_id!,
            ok: false, error: String(e?.message ?? e).slice(0, 300),
          },
        });
      }
    }
    return { bonus, sent };
  }

  /** Admin: bugun va keyingi 7 kundagi tug'ilgan kunlar (1-yanvar o'tkaziladi) */
  async upcoming(days = 7) {
    const branchId = currentBranchId();
    const db = this.db();
    const today = tashkentDateKey(new Date());
    const base = new Date(`${today}T00:00:00Z`);
    const keys = Array.from({ length: days + 1 }, (_, i) => {
      const d = new Date(base);
      d.setUTCDate(d.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    });
    const students = await db.student.findMany({
      where: { branch_id: branchId, status: "active", studentGroups: { some: { status: "active" } } },
      select: {
        id: true, full_name: true, birth_date: true, photo: true,
        studentGroups: { where: { status: "active" }, select: { groups: { select: { name: true } } } },
      },
    });
    const teachers = await db.teacher.findMany({
      where: { branch_id: branchId, status: "active", birth_date: { not: null } },
      select: { id: true, full_name: true, birth_date: true, photo: true },
    });
    const out: any[] = [];
    keys.forEach((k, i) => {
      for (const s of students) {
        if (this.isToday(s.birth_date, k)) {
          out.push({
            type: "student", id: s.id, full_name: s.full_name, photo: s.photo, date: k, in_days: i,
            age: Number(k.slice(0, 4)) - s.birth_date.getUTCFullYear(),
            groups: s.studentGroups.map((g) => g.groups.name),
          });
        }
      }
      for (const t of teachers) {
        if (this.isToday(t.birth_date, k)) {
          out.push({ type: "teacher", id: t.id, full_name: t.full_name, photo: t.photo, date: k, in_days: i });
        }
      }
    });
    return { success: true, data: out };
  }
}
