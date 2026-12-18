import { IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsUzPhone } from "src/common/validators/uz-phone";

export class SendOtpDto {
  @ApiProperty({ example: '+998901234567' })
  @IsUzPhone()
  @IsNotEmpty()
  phone: string;
}