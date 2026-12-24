import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsInt,
  IsNumber,
  Max,
  Min,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";

export class AttendanceDto {
  @ApiProperty()
  @IsNumber()
  student_id: number;

  @ApiProperty()
  @IsBoolean()
  isPresent: boolean;

  @ApiPropertyOptional({ description: "Kech kelgan daqiqalar (faqat kelganda)" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  late_minutes?: number | null;
}

export class CreateLessonDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  group_id?: number;

  @ApiProperty()
  @IsString()
  topic: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: "Jadvaldan tashqari dars kuni izohi (paket kurslarda majburiy)" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @ApiPropertyOptional({ description: "Paket kursdagi qo'shimcha dars: true — bepul (paketdan ayrilmaydi)" })
  @IsOptional()
  @IsBoolean()
  extra_free?: boolean;

  @ApiPropertyOptional({ type: [AttendanceDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => AttendanceDto)
  attendances?: AttendanceDto[]; // ✅ optional
}
