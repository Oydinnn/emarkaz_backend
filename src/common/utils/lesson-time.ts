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

/** Faqat TEACHER uchun chaqiriladi. Admin/SuperAdmin uchun tekshiruv yo'q. */
export function assertWithinLessonTime(
  group: {
    start_time: string;
    week_day: any;
    courses: { duration_hours: any };
  },
  lessonCreatedAt?: Date,
) {
  const now = tashkentNow();

  if (!group.week_day?.includes(now.weekDay)) {
    throw new ForbiddenException(
      "Bugun bu guruhning dars kuni emas. Faqat admin yuqlama qila oladi",
    );
  }

  const [h, m] = group.start_time.split(":").map(Number);
  const start = h * 60 + m;
  // Diqqat: Course.duration_hours ustunida DAQIQA saqlanadi (masalan 90 = 90 min)
  const end = start + Number(group.courses.duration_hours);

  if (now.minutes < start) {
    throw new ForbiddenException("Dars hali boshlanmadi");
  }
  if (now.minutes > end) {
    throw new ForbiddenException(
      "Dars vaqti tugagan. Faqat admin yuqlama qila oladi",
    );
  }

  // Eski dars yuqlamasini keyingi dars kunida o'zgartirib bo'lmasin
  if (lessonCreatedAt && tashkentNow(lessonCreatedAt).dateKey !== now.dateKey) {
    throw new ForbiddenException(
      "Bu dars boshqa kunga tegishli. Faqat admin yuqlama qila oladi",
    );
  }
}