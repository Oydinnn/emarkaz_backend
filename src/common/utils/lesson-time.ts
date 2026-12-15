import { ForbiddenException } from "@nestjs/common";

const TZ = "Asia/Tashkent";

export function tashkentNow(date = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TZ,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  return {
    weekDay: p.weekday.toUpperCase(), // MONDAY ... SUNDAY
    dateKey: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

const dateKeyFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Sanani Asia/Tashkent bo'yicha "YYYY-MM-DD" ko'rinishiga o'tkazadi */
export function tashkentDateKey(date: Date) {
  const p = Object.fromEntries(
    dateKeyFormatter.formatToParts(date).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
}

/** "YYYY-MM-DD" ni Lesson.lesson_date (@db.Date) uchun Date ga aylantiradi (UTC yarim tun, kun siljimaydi) */
export function lessonDateValue(dateKey: string) {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

/** Shu hafta kunidagi dars vaqti: kunga alohida vaqt bo'lsa o'sha, aks holda asosiy vaqt */
export function timeForDay(group: { start_time: string; day_times?: any }, weekDay: string): string {
  const t = group.day_times && typeof group.day_times === "object" ? group.day_times[weekDay] : null;
  return typeof t === "string" && t ? t : group.start_time;
}

/** Faqat TEACHER uchun chaqiriladi. Admin/SuperAdmin uchun tekshiruv yo'q. */
export function assertWithinLessonTime(
  group: {
    start_time: string;
    day_times?: any;
    week_day: any;
    courses: { duration_hours: any };
  },
  lessonCreatedAt?: Date,
) {
  const now = tashkentNow();

  if (!group.week_day?.includes(now.weekDay)) {
    throw new ForbiddenException(
      "Bugun bu guruhning dars kuni emas. Faqat admin yo'qlama qila oladi",
    );
  }

  const [h, m] = timeForDay(group, now.weekDay).split(":").map(Number);
  const start = h * 60 + m;
  // Diqqat: Course.duration_hours ustunida DAQIQA saqlanadi (masalan 90 = 90 min)
  const end = start + Number(group.courses.duration_hours);

  if (now.minutes < start) {
    throw new ForbiddenException("Dars hali boshlanmadi");
  }
  if (now.minutes > end) {
    throw new ForbiddenException(
      "Dars vaqti tugagan. Faqat admin yo'qlama qila oladi",
    );
  }

  // Eski dars yo'qlamasini keyingi dars kunida o'zgartirib bo'lmasin
  if (lessonCreatedAt && tashkentNow(lessonCreatedAt).dateKey !== now.dateKey) {
    throw new ForbiddenException(
      "Bu dars boshqa kunga tegishli. Faqat admin yo'qlama qila oladi",
    );
  }
}