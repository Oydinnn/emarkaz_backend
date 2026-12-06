import { Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Role, Status } from '@prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { JwtGenerateToken } from 'src/common/utills/jwt';
import { normalizeUsername } from 'src/common/utills/username';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';

/** User / Student / Teacher uchun bitta umumiy ko'rinish */
interface Account {
    kind: 'user' | 'student' | 'teacher';
    id: number;
    password: string;
    status: string;
    role: Role;
    branch_id: number | null;
}

@Injectable()
export class AuthService {
    constructor(
        private prisma: PrismaService,
        private jwtGenerateToken: JwtGenerateToken,
    ) { }

    /** Login oldidan token yo'q, shuning uchun tenant filtrisiz (xom) klient */
    private get raw() {
        return this.prisma.$raw();
    }

    private async findAccount(username: string): Promise<Account | null> {
        const user = await this.raw.user.findUnique({ where: { username } });
        if (user) return { kind: 'user', ...this.pick(user), role: user.role };

        const student = await this.raw.student.findUnique({ where: { username } });
        if (student) return { kind: 'student', ...this.pick(student), role: Role.STUDENT };

        const teacher = await this.raw.teacher.findUnique({ where: { username } });
        if (teacher) return { kind: 'teacher', ...this.pick(teacher), role: Role.TEACHER };

        return null;
    }

    private pick(r: { id: number; password: string; status: any; branch_id: number | null }) {
        return { id: r.id, password: r.password, status: String(r.status), branch_id: r.branch_id };
    }

    async userLogin(payload: LoginDto) {
        const fail = () => new UnauthorizedException("Login yoki parol noto'g'ri");

        const acc = await this.findAccount(normalizeUsername(payload.username));
        if (!acc) throw fail();

        const isMatch = await bcrypt.compare(payload.password, acc.password);
        if (!isMatch) throw fail();

        // Nofaol hisob kira olmaydi
        if (acc.status !== 'active') throw fail();

        // Filial: SUPERADMIN filialsiz, qolganlari faol filialga tegishli bo'lishi shart
        if (acc.branch_id === null) {
            if (acc.role !== Role.SUPERADMIN) throw fail();
        } else {
            const branch = await this.raw.branch.findUnique({ where: { id: acc.branch_id } });
            if (!branch || branch.status !== Status.active) throw fail();
        }

        const tokenPayload = { id: acc.id, role: acc.role, branch_id: acc.branch_id };
        return {
            success: true,
            message: "Tizimga muvaffaqiyatli kirdingiz",
            role: acc.role,
            branch_id: acc.branch_id,
            accessToken: this.jwtGenerateToken.generateAccessToken(tokenPayload),
            refreshToken: this.jwtGenerateToken.generateRefreshToken(tokenPayload),
        };
    }

    async refreshToken(payload: RefreshTokenDto) {
        const user = await this.jwtGenerateToken.verifyToken(payload.token);
        if (!user || user.typ !== "refresh") throw new UnauthorizedException("Invalid token");
        delete user.exp;
        delete user.iat;
        const accessToken = this.jwtGenerateToken.generateAccessToken(user);
        return { success: true, message: "Token refreshed succesfully", accessToken };
    }
}