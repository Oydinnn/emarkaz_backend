import { ApiProperty } from "@nestjs/swagger";
import { BillingType, Status } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min, ValidateIf } from "class-validator";


export class UpdateCourseDto{
    @ApiProperty()
    @IsOptional()
    @IsString()
    name!:string

    @ApiProperty()
    @IsOptional()
    description!:string

    @ApiProperty()
    @IsOptional()
    @IsNumber()
    price!:number

    @ApiProperty()
    @IsOptional()
    @IsNumber()
    duration_month!: number

    @ApiProperty()
    @IsOptional()
    @IsNumber()
    duration_hours!: number

    @ApiProperty({ enum: BillingType, required: false, default: 'MONTHLY', description: "MONTHLY: har oy to'lanadi. PACKAGE: har N ta dars uchun" })
    @IsOptional()
    @IsEnum(BillingType)
    billing_type?: BillingType

    @ApiProperty({ required: false, example: 8, description: "Faqat PACKAGE uchun: paketdagi darslar soni" })
    @ValidateIf((o) => o.package_lessons !== null && o.package_lessons !== undefined)
    @IsInt()
    @Min(1)
    @Max(50)
    package_lessons?: number | null

    @ApiProperty({ required: false, default: false, description: "Faqat MONTHLY: qo'shimcha (bepul) darslar bo'ladi" })
    @IsOptional()
    @IsBoolean()
    allow_extra_lessons?: boolean

    @ApiProperty({ enum: Status, required: false, default: 'active' })
    @IsOptional()
    @IsEnum(Status)
    status?:Status 
}

