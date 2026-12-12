import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Role } from "@prisma/client";
import { PrismaService } from "src/core/database/prisma.service";

/** SUPERADMIN yoki filialning asosiy admini. AuthGuard dan keyin ishlatiladi. */
@Injectable()
export class BranchOwnerGuard implements CanActivate {
  constructor(private prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest()["user"];
    if (user?.role === Role.SUPERADMIN) return true;
    if (user?.role === Role.ADMIN) {
      const acc = await this.prisma.$raw().user.findUnique({
        where: { id: user.id },
        select: { is_branch_owner: true },
      });
      if (acc?.is_branch_owner) return true;
    }
    throw new ForbiddenException("Buni faqat filialning asosiy admini qila oladi");
  }
}
