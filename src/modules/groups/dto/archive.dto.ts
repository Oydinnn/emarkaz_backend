import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength } from "class-validator";


export class ArchiveStudentDto {
  @ApiPropertyOptional({ example: "Probniydan keyin kelmadi" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class RestoreStudentDto {
  @ApiPropertyOptional({ description: "Ogohlantirish (xona sig'imi va h.k.) bo'lsa ham qaytarish" })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class TelegramChatDto {
  @ApiPropertyOptional({ example: "-1001234567890", description: "null = uzish" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  chat_id?: string | null;

  @ApiPropertyOptional({ example: "Gitara Alim ota-onalar" })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  chat_title?: string | null;
}

export class TransferStudentDto {
  @ApiProperty({ example: 3, description: "Yangi guruh id" })
  @IsInt()
  to_group_id: number;

  @ApiPropertyOptional({ description: "Ogohlantirish (xona sig'imi va h.k.) bo'lsa ham o'tkazish" })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class JoinedAtDto {
  @ApiProperty({ example: "2026-12-02", description: "Guruhga haqiqiy qo'shilgan sana" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "Sana YYYY-MM-DD formatida bo'lishi kerak" })
  date: string;
}
