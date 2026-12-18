import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsNotEmpty, IsOptional, IsString } from "class-validator";
import { IsUzPhone } from "src/common/validators/uz-phone";

export class UpdatePasswordDto {
  @ApiPropertyOptional({ example: "770-markaz" })
  @IsOptional()
  @IsString()
  branch_slug?: string;

  @ApiProperty()
  @IsString()
  @IsUzPhone()
  phone: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  password: string;
}
