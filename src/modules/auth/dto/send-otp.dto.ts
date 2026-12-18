import { ApiProperty } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { IsUzPhone } from "src/common/validators/uz-phone";

export class SendOtpPhoneDto{
  @ApiProperty()
  @IsString()
  @IsUzPhone()
  phone: string;
}
