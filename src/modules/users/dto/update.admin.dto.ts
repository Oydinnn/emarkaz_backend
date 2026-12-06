import { ApiPropertyOptional } from "@nestjs/swagger"
import { Status } from "@prisma/client"
import { IsEnum, IsMobilePhone, IsNotEmpty, IsOptional, IsString, MinLength } from "class-validator"
import { UsernameField } from "src/common/utills/username"

export class UpdateAdminDto {
    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    first_name?: string

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    last_name?: string

    @IsOptional()
    @UsernameField()
    username?: string

    @ApiPropertyOptional()
    @IsOptional()
    @IsMobilePhone("uz-UZ")
    phone?: string

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    address?: string

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MinLength(6)
    password?: string

    @ApiPropertyOptional({ enum: Status })
    @IsOptional()
    @IsEnum(Status)
    status?: Status
}