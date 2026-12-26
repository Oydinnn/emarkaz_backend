import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { Type } from "class-transformer"
import { IsDateString, IsIn, IsNumber, IsOptional, IsString, MaxLength, MinLength } from "class-validator"

export const DEADLINE_MODES = ["24h", "48h", "next_lesson", "custom"] as const

export class CreateHomeworkDto {
    @ApiProperty()
    @IsNumber()
    @Type(() => Number)
    lesson_id: number

    @ApiProperty()
    @IsNumber()
    @Type(() => Number)
    group_id: number

    @ApiProperty()
    @IsString()
    @MinLength(1, { message: "Vazifa matnini yozing" })
    @MaxLength(20000)
    title: string

    @ApiPropertyOptional({ enum: DEADLINE_MODES, description: "Berilmasa 24 soat" })
    @IsOptional()
    @IsIn(DEADLINE_MODES as unknown as string[], { message: "Muddat turi noto'g'ri" })
    deadline_mode?: string

    @ApiPropertyOptional({ example: "2026-12-27T18:00:00+05:00", description: "deadline_mode=custom bo'lsa" })
    @IsOptional()
    @IsDateString({}, { message: "Muddat sanasi noto'g'ri" })
    deadline?: string
}

export class UpdateHomeworkDto {
    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MinLength(1, { message: "Vazifa matnini yozing" })
    @MaxLength(20000)
    title?: string

    @ApiPropertyOptional({ enum: DEADLINE_MODES })
    @IsOptional()
    @IsIn(DEADLINE_MODES as unknown as string[], { message: "Muddat turi noto'g'ri" })
    deadline_mode?: string

    @ApiPropertyOptional()
    @IsOptional()
    @IsDateString({}, { message: "Muddat sanasi noto'g'ri" })
    deadline?: string

    @ApiPropertyOptional({ description: "true — biriktirilgan faylni olib tashlash" })
    @IsOptional()
    @IsIn(["true", "false"])
    remove_file?: string
}
