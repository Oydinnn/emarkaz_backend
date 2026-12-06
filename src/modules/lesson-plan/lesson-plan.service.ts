import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { Role } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";
import { SavePlanDto } from "./dto/save.plan.dto";

const WEEKDAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);

function monthBounds(month: string) {
    const [y, m] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
        first: `${month}-01`,
        last: `${month}-${String(last).padStart(2, "0")}`,
        days: last,
    };
}

@Injectable()
export class LessonPlanService {
    constructor(private prisma: PrismaService) { }

    private currentMonth() {
        return new Date().toISOString().slice(0, 7);
    }

    /** Guruh shu filialniki ekanini (tenant filtri) va foydalanuvchi unga bog'liqligini tekshiradi */
    private async loadGroup(groupId: number, user: { id: number; role: string }) {
        const group = await this.prisma.group.findUnique({
            where: { id: groupId },
            select: {
                id: true, name: true, branch_id: true,
                week_day: true, start_time: true, start_date: true,
            },
        });
        if (!group) throw new NotFoundException("Guruh topilmadi");

        if (user.role === Role.TEACHER) {
            const link = await this.prisma.groupTeacher.findFirst({
                where: { group_id: groupId, teacher_id: user.id },
            });
            if (!link) throw new ForbiddenException("Bu sizning guruhingiz emas");
        } else if (user.role === Role.STUDENT) {
            const link = await this.prisma.studentGroup.findFirst({
                where: { group_id: groupId, student_id: user.id, status: "active" },
            });
            if (!link) throw new ForbiddenException("Bu sizning guruhingiz emas");
        }
        return group;
    }

    async getPlan(groupId: number, month: string | undefined, user: { id: number; role: string }) {
        const m = month || this.currentMonth();
        if (!MONTH_RE.test(m)) throw new BadRequestException("Oy YYYY-MM formatida bo'lishi kerak");

        const group = await this.loadGroup(groupId, user);
        const b = monthBounds(m);
        const startIso = toIso(group.start_date);

        const days: string[] = [];
        for (let d = 1; d <= b.days; d++) {
            const iso = `${m}-${String(d).padStart(2, "0")}`;
            const weekday = WEEKDAYS[toDate(iso).getUTCDay()];
            if (group.week_day.includes(weekday) && iso >= startIso) days.push(iso);
        }

        const saved = await this.prisma.lessonPlan.findMany({
            where: { group_id: groupId, date: { gte: toDate(b.first), lte: toDate(b.last) } },
            orderBy: { date: "asc" },
            select: { date: true, topic: true, description: true },
        });

        return {
            success: true,
            data: {
                month: m,
                group: { id: group.id, name: group.name, start_time: group.start_time, week_day: group.week_day },
                days,
                items: saved.map((s) => ({
                    date: toIso(s.date),
                    topic: s.topic,
                    description: s.description,
                })),
            },
        };
    }

    async savePlan(groupId: number, payload: SavePlanDto, user: { id: number; role: string }) {
        const group = await this.loadGroup(groupId, user);
        const b = monthBounds(payload.month);

        const items = payload.items
            .map((i) => ({ ...i, topic: i.topic.trim(), description: i.description?.trim() || null }))
            .filter((i) => i.topic);

        const seen = new Set<string>();
        for (const i of items) {
            const parsed = toDate(i.date);
            if (Number.isNaN(parsed.getTime()) || toIso(parsed) !== i.date) {
                throw new BadRequestException(`Sana noto'g'ri: ${i.date}`);
            }
            if (i.date < b.first || i.date > b.last) {
                throw new BadRequestException(`${i.date} tanlangan oyga kirmaydi`);
            }
            if (seen.has(i.date)) throw new BadRequestException(`${i.date} sanasi takrorlangan`);
            seen.add(i.date);
        }

        // Shu oyda mavzusi qolmagan sanalar o'chadi
        await this.prisma.lessonPlan.deleteMany({
            where: {
                group_id: groupId,
                date: { gte: toDate(b.first), lte: toDate(b.last) },
                NOT: { date: { in: items.map((i) => toDate(i.date)) } },
            },
        });

        for (const i of items) {
            const date = toDate(i.date);
            await this.prisma.lessonPlan.upsert({
                where: { group_id_date: { group_id: groupId, date } },
                create: {
                    group_id: groupId,
                    date,
                    topic: i.topic,
                    description: i.description,
                    branch_id: group.branch_id,
                },
                update: { topic: i.topic, description: i.description },
            });
        }

        return { success: true, message: "Dars rejasi saqlandi", data: { saved: items.length } };
    }
}