import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString, MinLength } from "class-validator";

export class LoginDto {
  @ApiProperty({ example: "ali_valiyev" })
  @IsString()
  @IsNotEmpty()
  username!: string;

  @ApiProperty({ example: "Parol123!" })
  @IsString()
  @MinLength(6)
  @IsNotEmpty()
  password!: string;
}