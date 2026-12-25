import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

export const WEEK_DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class BusyDto {
  @ApiPropertyOptional({ example: 3, description: "Admin uchun majburiy; ustoz o'ziga qo'shadi" })
  @IsOptional()
  @IsInt()
  teacher_id?: number;

  @ApiProperty({ example: "MONDAY", enum: WEEK_DAYS })
  @IsIn(WEEK_DAYS as unknown as string[], { message: "Kunni tanlang" })
  week_day: string;

  @ApiProperty({ example: "09:00" })
  @Matches(TIME, { message: "Boshlanish vaqti SS:DD ko'rinishida bo'lsin" })
  start_time: string;

  @ApiProperty({ example: "17:00" })
  @Matches(TIME, { message: "Tugash vaqti SS:DD ko'rinishida bo'lsin" })
  end_time: string;

  @ApiProperty({ example: "Boshqa ish" })
  @IsString()
  @MinLength(1, { message: "Izoh yozing" })
  @MaxLength(40, { message: "Izoh ko'pi bilan 40 ta belgi" })
  title: string;
}
