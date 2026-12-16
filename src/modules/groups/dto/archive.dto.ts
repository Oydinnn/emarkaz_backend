import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, MaxLength } from "class-validator";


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
