import { ApiProperty } from "@nestjs/swagger"
import { Transform } from "class-transformer"
import { IsDateString, IsEmail, IsOptional, IsString } from "class-validator"
import { UsernameField } from "src/common/utills/username"
import { StudentContactDto } from "./contact.dto"
import { IsUzPhone } from "src/common/validators/uz-phone";


export class CreateStudentDto extends StudentContactDto {
    @ApiProperty()
    @IsString()
    full_name: string

    @UsernameField()
    username: string

    @ApiProperty()
    @IsString()
    password: string

    @ApiProperty()
    @IsUzPhone()
    phone: string
    @ApiProperty()
    @IsDateString()
    birth_date: string

    @ApiProperty()
    @IsString()
    address: string

    @ApiProperty({ type: [Number], example: [1, 2] })
    @IsOptional()
    @Transform(({ value }) => {
    if (!value) return [];
    if (typeof value === "string") {
        return value.split(",").map((v) => Number(v.trim()));
    }
    if (Array.isArray(value)) {
        return value.map((v) => Number(v));
    }
    return [];
    }, { toClassOnly: true })
    groups?: number[];
}
