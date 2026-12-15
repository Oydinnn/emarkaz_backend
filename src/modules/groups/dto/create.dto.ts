import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {  WeekDay } from "@prisma/client";
import { Type } from "class-transformer";
import { IsArray, IsBoolean, IsDateString, IsEnum, IsNumber, IsObject, IsOptional, IsString } from "class-validator";


export class CreateGroupDto {
    @ApiProperty()
    @IsString()
    name: string

    @ApiProperty()
    @IsOptional()
    description: string

    @ApiProperty()
    @IsNumber()
    course_id: number

    @ApiProperty()
    @IsNumber()
    room_id: number

    @ApiProperty()
    @IsDateString()
    start_date: string

    @ApiProperty({ enum: WeekDay, isArray: true })
    @IsEnum(WeekDay, { each: true })
    week_day: WeekDay[];

    @ApiProperty()
    @IsString()
    start_time: string

    @ApiPropertyOptional({ example: { SUNDAY: "15:00" }, description: "Kunlarga qarab boshqa vaqt; yo'q kunlar start_time da" })
    @IsOptional()
    @IsObject()
    day_times?: Record<string, string> | null

    @ApiProperty()
    @IsNumber()
    max_student: number

    @ApiProperty({type: [Number], example: [1, 2]})
    @IsOptional()
    @IsArray()
    @IsNumber({}, { each: true })
    teachers?: number[]


    @ApiProperty({type: [Number], example: [1, 2]})
    @IsOptional()
    @IsArray()
    @IsNumber({}, { each: true }) 
    @Type(() => Number)
    students?: number[]

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    force?: boolean
}
