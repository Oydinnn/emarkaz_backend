import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize, IsArray, IsDateString, IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength,
  ValidateNested,
} from "class-validator";

export enum ExamModeDto {
  OFFLINE = "OFFLINE",
  ONLINE = "ONLINE",
}

export class ExamDto {
  @ApiProperty({ example: "1-oy yakuniy imtihoni" })
  @IsString()
  @MinLength(2, { message: "Nomi kamida 2 ta belgi" })
  @MaxLength(120)
  title: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ enum: ExamModeDto })
  @IsEnum(ExamModeDto, { message: "Turi: OFFLINE yoki ONLINE" })
  mode: ExamModeDto;

  @ApiProperty({ example: "2026-12-25T10:00:00+05:00" })
  @IsDateString({}, { message: "Boshlanish vaqti noto'g'ri" })
  start_at: string;

  @ApiProperty({ example: "2026-12-25T12:00:00+05:00" })
  @IsDateString({}, { message: "Tugash vaqti noto'g'ri" })
  end_at: string;

  @ApiProperty({ example: 60, required: false })
  @IsOptional()
  @IsInt()
  @Min(1, { message: "O'tish bali kamida 1" })
  @Max(100, { message: "O'tish bali ko'pi bilan 100" })
  pass_score?: number;
}

export class GradeItemDto {
  @IsInt()
  student_id: number;

  @IsInt({ message: "Ball butun son bo'lsin" })
  @Min(0, { message: "Ball 0 dan kam bo'lmaydi" })
  @Max(100, { message: "Ball 100 dan oshmaydi" })
  score: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class GradesDto {
  @ApiProperty({ type: [GradeItemDto] })
  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => GradeItemDto)
  grades: GradeItemDto[];
}

export class ReturnDto {
  @ApiProperty({ example: "Fayl ochilmayapti, qayta yuboring" })
  @IsString()
  @MinLength(3, { message: "Izoh kamida 3 ta belgi" })
  @MaxLength(1000)
  comment: string;
}

export class SubmitDto {
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  answer_text?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  answer_link?: string;
}
