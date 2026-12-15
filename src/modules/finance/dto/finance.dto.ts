import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { DiscountType, PaymentMethod, RateType } from "@prisma/client";
import { Type } from "class-transformer";
import {
  IsBoolean, IsDateString, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional,
  IsString, Matches, Max, MaxLength, Min,
} from "class-validator";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_MSG = { message: "Oy YYYY-MM formatida bo'lishi kerak" };
/** Oylik kurs: "YYYY-MM". Paket kurs: "P0001" (1-paket), "P0002" ... */
const PERIOD = /^(\d{4}-(0[1-9]|1[0-2])|P\d{4})$/;
const PERIOD_MSG = { message: "Davr YYYY-MM (oylik kurs) yoki P0001 (paket kurs) formatida bo'lishi kerak" };

export class GroupQueryDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  group_id: number;
}

export class MonthQueryDto {
  @ApiProperty({ example: "2026-12" })
  @Matches(MONTH, MONTH_MSG)
  month: string;
}

export class ChargesQueryDto extends MonthQueryDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  group_id: number;
}

export class CreatePaymentDto {
  @ApiProperty() @IsInt() student_id: number;
  @ApiProperty() @IsInt() group_id: number;

  @ApiProperty({ example: "2026-12", description: "Oylik kurs: YYYY-MM. Paket kurs: P0001, P0002 ..." })
  @Matches(PERIOD, PERIOD_MSG)
  month: string;

  @ApiProperty() @IsInt() @Min(1) @Max(1_000_000_000) amount: number;

  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiPropertyOptional({ example: "2026-12-12" })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString()
  paid_at?: string;

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(300)
  note?: string;
}

export class CancelDto {
  @ApiProperty()
  @IsString() @IsNotEmpty() @MaxLength(300)
  reason: string;
}

export class CreateDiscountDto {
  @ApiProperty() @IsInt() student_id: number;
  @ApiProperty() @IsInt() group_id: number;

  @ApiProperty({ enum: DiscountType })
  @IsEnum(DiscountType)
  type: DiscountType;

  @ApiProperty() @IsNumber() @Min(1) @Max(1_000_000_000) value: number;

  @ApiProperty({ example: "Aka-uka" })
  @IsString() @IsNotEmpty() @MaxLength(200)
  reason: string;

  @ApiProperty({ description: "true: ustoz oyligiga ta'sir qiladi (teacher_amount majburiy)" })
  @IsBoolean()
  affects_salary: boolean;

  @ApiPropertyOptional({ example: 200000, description: "affects_salary=true: shu talaba uchun ustozga qoladigan summa" })
  @IsOptional()
  @IsInt() @Min(0) @Max(1_000_000_000)
  teacher_amount?: number;

  @ApiProperty({ example: "2026-12", description: "Oylik kurs: YYYY-MM. Paket kurs: P0001 ..." })
  @Matches(PERIOD, PERIOD_MSG)
  from_month: string;

  @ApiPropertyOptional({ example: "2027-02" })
  @IsOptional()
  @Matches(PERIOD, PERIOD_MSG)
  to_month?: string;
}

export class SetRateDto {
  @ApiProperty() @IsInt() group_id: number;
  @ApiProperty() @IsInt() teacher_id: number;

  @ApiProperty({ enum: RateType })
  @IsEnum(RateType)
  type: RateType;

  @ApiProperty({ description: "FIXED: har bir o'quvchi uchun so'm. PERCENT: 0-100" })
  @IsNumber() @Min(0) @Max(1_000_000_000)
  value: number;
}

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DATE_MSG = { message: "Sana YYYY-MM-DD formatida bo'lishi kerak" };

export class LessonCancelQueryDto extends MonthQueryDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  group_id: number;
}

export class CreateLessonCancelDto {
  @ApiProperty() @IsInt() group_id: number;

  @ApiProperty({ example: "2026-12-31" })
  @Matches(DATE, DATE_MSG)
  date: string;

  @ApiProperty({ example: "Yangi yil bayrami" })
  @IsString() @IsNotEmpty() @MaxLength(200)
  reason: string;
}

export class SetExcusedDto {
  @ApiProperty() @IsInt() group_id: number;
  @ApiProperty() @IsInt() student_id: number;

  @ApiProperty({ example: "2026-12-09" })
  @Matches(DATE, DATE_MSG)
  date: string;

  @ApiProperty({ description: "true: sababli (paketdan dars ayrilmaydi)" })
  @IsBoolean()
  excused: boolean;
}

export class SetTrialDto {
  @ApiProperty() @IsInt() group_id: number;
  @ApiProperty() @IsInt() student_id: number;

  @ApiProperty({ example: "2026-12-09" })
  @Matches(DATE, DATE_MSG)
  date: string;

  @ApiProperty({ description: "true: probniy dars (bepul, ustozga pul yozilmaydi, paketdan ayrilmaydi)" })
  @IsBoolean()
  is_trial: boolean;
}

export class ApprovePayrollDto extends MonthQueryDto {
  @ApiProperty() @IsInt() teacher_id: number;
}
