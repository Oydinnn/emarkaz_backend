import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export const THANKS_REASONS = ["HELP", "SWAP", "ADVICE", "MOOD", "BIRTHDAY", "OTHER"] as const;

export class ThanksDto {
  @ApiProperty({ example: 3 })
  @IsInt()
  to_teacher_id: number;

  @ApiProperty({ example: "SWAP", enum: THANKS_REASONS })
  @IsIn(THANKS_REASONS as unknown as string[], { message: "Sababni tanlang" })
  reason: string;

  @ApiPropertyOptional({ example: "Juda katta rahmat!" })
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: "Matn ko'pi bilan 200 ta belgi" })
  text?: string;
}

export class PhoneVisibilityDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  show_phone: boolean;
}

export class TeacherBonusDto {
  @ApiProperty({ example: 3 })
  @IsInt()
  teacher_id: number;

  @ApiProperty({ example: 1000 })
  @IsInt({ message: "Summa butun son bo'lsin" })
  @Min(1, { message: "Summa kamida 1" })
  @Max(100000, { message: "Summa ko'pi bilan 100 000" })
  amount: number;

  @ApiProperty({ example: "Ochiq dars o'tkazgani uchun" })
  @IsString()
  @MinLength(3, { message: "Izoh kamida 3 ta belgi" })
  @MaxLength(200)
  note: string;
}
