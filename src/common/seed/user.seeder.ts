import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "src/core/database/prisma.service";
import * as bcrypt from "bcrypt";
import { Role } from "@prisma/client";
import { normalizeUsername } from "src/common/utills/username";

@Injectable()
export default class UserSeeder implements OnModuleInit {
  constructor(private prisma: PrismaService) {}

  async onModuleInit() {
    await this.seedSuperAdmin();
  }

  async seedSuperAdmin() {
    const raw = this.prisma.$raw();
    const phone = process.env.SEED_ADMIN_PHONE;
    const password = process.env.SEED_ADMIN_PASSWORD;
    const username = normalizeUsername(
      process.env.SEED_ADMIN_USERNAME || "superadmin",
    );

    if (!phone || !password) {
      Logger.warn("SEED_ADMIN_PHONE yoki SEED_ADMIN_PASSWORD yo'q: SUPERADMIN yaratilmadi");
      return;
    }

    const exist = await raw.user.findFirst({
      where: { role: Role.SUPERADMIN, branch_id: null },
    });
    if (exist) {
      Logger.log("✅ SUPERADMIN already exists");
      return;
    }

    await raw.user.create({
      data: {
        first_name: "Super",
        last_name: "Admin",
        username,
        phone,
        password: await bcrypt.hash(password, 10),
        address: "Toshkent",
        role: Role.SUPERADMIN,
        status: "active",
      },
    });
    Logger.log("✅ SUPERADMIN created successfully");
  }
}