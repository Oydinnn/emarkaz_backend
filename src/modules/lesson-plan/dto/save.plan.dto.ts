import { Type } from "class-transformer"
import {
    ArrayMaxSize, IsArray, IsOptional, IsString, Matches, MaxLength, ValidateNested,
} from "class-validator"

export class PlanItemDto {
    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "Sana YYYY-MM-DD formatida bo'lishi kerak" })
    date: string

    @IsString()
    @MaxLength(200)
    topic: string

    @IsOptional()
    @IsString()
    @MaxLength(1000)
    description?: string
}

export class SavePlanDto {
    @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: "Oy YYYY-MM formatida bo'lishi kerak" })
    month: string

    @IsArray()
    @ArrayMaxSize(62)
    @ValidateNested({ each: true })
    @Type(() => PlanItemDto)
    items: PlanItemDto[]
}