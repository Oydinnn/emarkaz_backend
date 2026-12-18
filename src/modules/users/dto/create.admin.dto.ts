import { ApiProperty } from "@nestjs/swagger"
import { IsNotEmpty, IsString, MinLength } from "class-validator"
import { UsernameField } from "src/common/utills/username"
import { IsUzPhone } from "src/common/validators/uz-phone";

export class CreateAdminDto {
    @ApiProperty()
    @IsString()
    @IsNotEmpty()
    first_name: string

    @UsernameField()
    username: string

    @ApiProperty()
    @IsString()
    @IsNotEmpty()
    last_name: string

    @ApiProperty()
    @IsString()
    @MinLength(6)
    password: string

    @ApiProperty()
    @IsUzPhone()
    phone: string

    @ApiProperty()
    @IsString()
    @IsNotEmpty()
    address: string
}