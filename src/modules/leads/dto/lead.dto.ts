import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength,
} from "class-validator";
import { IsUzPhone } from "src/common/validators/uz-phone";

export const LEAD_SOURCES = ["INSTAGRAM", "TELEGRAM", "FRIEND", "WALKIN", "OTHER"] as const;

export class LeadDto {
  @ApiProperty({ example: "Karimova Yulduzxon" })
  @IsString()
  @MinLength(3, { message: "Ism kamida 3 ta belgi" })
  @MaxLength(80)
  full_name: string;

  @ApiProperty({ example: "+998998341083" })
  @IsUzPhone()
  phone: string;

  @ApiPropertyOptional({ example: 43 })
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(99)
  age?: number | null;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @IsInt()
  course_id?: number | null;

  @ApiPropertyOptional({ example: "Chorshanba 11:00, ayol ustoz" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  wish?: string | null;

  @ApiPropertyOptional({ enum: LEAD_SOURCES })
  @IsOptional()
  @IsIn(LEAD_SOURCES as unknown as string[])
  source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class LeadTrialDto {
  @ApiProperty({ example: 5 })
  @IsInt()
  group_id: number;

  @ApiProperty({ example: "2026-12-26" })
  @IsDateString({}, { message: "Sana noto'g'ri" })
  trial_date: string;

  @ApiPropertyOptional({ description: "Tizimdagi o'quvchi (bo'lmasa telefon bo'yicha topiladi)" })
  @IsOptional()
  @IsInt()
  student_id?: number;
}

export class LeadLostDto {
  @ApiProperty({ example: "Narxi qimmat" })
  @IsString()
  @MinLength(3, { message: "Sababini yozing (kamida 3 ta belgi)" })
  @MaxLength(200)
  reason: string;

  @ApiPropertyOptional({ description: "Probniy guruhidan arxivlash" })
  @IsOptional()
  @IsBoolean()
  archive_from_group?: boolean;
}
