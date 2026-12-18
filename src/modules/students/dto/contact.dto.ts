import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";
import { IsUzPhone } from "src/common/validators/uz-phone";

// Bo'sh qator null ga aylanadi: tahrirlashda maydonni tozalash uchun
const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() || null : value;

export const PARENT_RELATIONS = ["father", "mother", "guardian", "other"];

// Ota-ona va qo'shimcha aloqa ma'lumotlari (hammasi ixtiyoriy)
export class StudentContactDto {
  @ApiPropertyOptional({ description: "Ota-ona yoki vasiyning F.I.O." })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(120)
  parent_full_name?: string | null;

  @ApiPropertyOptional({ example: "+998901234567" })
  @IsOptional()
  @Transform(emptyToNull)
  @IsUzPhone()
  parent_phone?: string | null;

  @ApiPropertyOptional({ enum: PARENT_RELATIONS })
  @IsOptional()
  @Transform(emptyToNull)
  @IsIn(PARENT_RELATIONS)
  parent_relation?: string | null;

  @ApiPropertyOptional({ example: "+998901234567" })
  @IsOptional()
  @Transform(emptyToNull)
  @IsUzPhone()
  extra_phone?: string | null;

  @ApiPropertyOptional({ example: "@username" })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(/^(@|https?:\/\/t\.me\/)?[A-Za-z0-9_]{4,32}$/, {
    message: "Telegram username noto'g'ri",
  })
  telegram?: string | null;

  @ApiPropertyOptional({ example: "@username", description: "1-ota-ona Telegrami" })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(/^(@|https?:\/\/t\.me\/)?[A-Za-z0-9_]{4,32}$/, {
    message: "Telegram username noto'g'ri",
  })
  parent_telegram?: string | null;

  @ApiPropertyOptional({ description: "Ikkinchi ota-ona F.I.O." })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(120)
  parent2_full_name?: string | null;

  @ApiPropertyOptional({ example: "+998901234567" })
  @IsOptional()
  @Transform(emptyToNull)
  @IsUzPhone()
  parent2_phone?: string | null;

  @ApiPropertyOptional({ enum: PARENT_RELATIONS })
  @IsOptional()
  @Transform(emptyToNull)
  @IsIn(PARENT_RELATIONS)
  parent2_relation?: string | null;

  @ApiPropertyOptional({ example: "@username", description: "Ikkinchi ota-ona Telegrami" })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(/^(@|https?:\/\/t\.me\/)?[A-Za-z0-9_]{4,32}$/, {
    message: "Telegram username noto'g'ri",
  })
  parent2_telegram?: string | null;

  @ApiPropertyOptional({ description: "Adminning ichki izohi" })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}
