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
