import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MailerModule } from '@nestjs-modules/mailer';
import { HandlebarsAdapter } from '@nestjs-modules/mailer/dist/adapters/handlebars.adapter';
import { join } from "path";
import { ServeStaticModule } from '@nestjs/serve-static';

import { PrismaModule } from './core/database/prisma.module';
import { UsersModule } from './modules/users/users.module';
import { StudentsModule } from './modules/students/students.module';
import { TeachersModule } from './modules/teachers/teachers.module';
import { CoursesModule } from './modules/courses/courses.module';
import { GroupsModule } from './modules/groups/groups.module';
import { RoomsModule } from './modules/rooms/rooms.module';
import { AuthModule } from './modules/auth/auth.module';
import { LessonsModule } from './modules/lessons/lessons.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { HomeworkModule } from './modules/homework/homework.module';
import { SeederModule } from './common/seed/seeder.module';
import { EmailModule } from './common/email/email.module';
import { FilesModule } from './modules/files/files.module';
import { RedisModule } from './common/redis/redis.module';
import { BranchesModule } from './modules/branches/branches.module';
import { JwtModule } from '@nestjs/jwt';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LessonPlanModule } from './modules/lesson-plan/lesson-plan.module';

import { FinanceModule } from './modules/finance/finance.module';
import { BonusModule } from './modules/bonus/bonus.module';
import { ShopModule } from './modules/shop/shop.module';
import { ExamsModule } from './modules/exams/exams.module';
import { TeamModule } from './modules/team/team.module';
import { TeacherScheduleModule } from './modules/schedule/schedule.module';
import { LeadsModule } from './modules/leads/leads.module';
import { TelegramModule } from './common/telegram/telegram.module';

@Module({
  imports: [
    TelegramModule,
    // Umumiy chegara: bitta IP uchun daqiqada 100 so'rov (login uchun qattiqroq, auth.controller.ts da)
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),

    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
      }),
    }),
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), "src", "uploads"),
      serveRoot: "/files"
    }),

    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    // ✅ MAILER MODULNI QO'SHING
    MailerModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        transport: {
          host: configService.get('SMTP_HOST') || 'smtp.gmail.com',
          port: parseInt(configService.get('SMTP_PORT') || '587'),
          secure: configService.get('SMTP_SECURE') === 'true' ? true : false,
          auth: {
            user: configService.get('SMTP_USER') || configService.get('EMAIL'),
            pass: configService.get('SMTP_PASSWORD') || configService.get('EMAIL_PASSWORD'),
          },
        },
        defaults: {
          from: `"CRM System" <${configService.get('SMTP_FROM') || configService.get('EMAIL')}>`,
        },
        template: {
          dir: join(process.cwd(), 'src', 'templates'),
          adapter: new HandlebarsAdapter(),
          options: {
            strict: true,
          },
        },
      }),
      inject: [ConfigService],
    }),

    // ✅ EMAIL MODULNI QO'SHING
    EmailModule,

    AuthModule,
    PrismaModule,
    UsersModule,
    StudentsModule,
    TeachersModule,
    CoursesModule,
    GroupsModule,
    RoomsModule,
    LessonsModule,
    AttendanceModule,
    BonusModule,
    ShopModule,
    ExamsModule,
    TeamModule,
    TeacherScheduleModule,
    LeadsModule,
    HomeworkModule,
    SeederModule,
    FilesModule,
    RedisModule,
    BranchesModule,
    LessonPlanModule,
    FinanceModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule { }