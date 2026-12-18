import { IsString, MinLength, MaxLength, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsUzPhone } from "src/common/validators/uz-phone";

export class VerifyOtpDto {
  @ApiProperty({ example: '+998901234567' })
  @IsUzPhone()
  @IsNotEmpty()
  phone: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @MinLength(4)
  @MaxLength(6)
  @IsNotEmpty()
  otp: string;
}