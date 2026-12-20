import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsString, MaxLength, MinLength, NotEquals } from "class-validator";

export class ManualBonusDto {
  @ApiProperty({ example: 500, description: "Musbat — berish, manfiy — ayirish" })
  @IsInt()
  @NotEquals(0)
  amount: number;

  @ApiProperty({ example: "Olimpiada g'olibi" })
  @IsString()
  @MinLength(3, { message: "Izoh kamida 3 ta belgi" })
  @MaxLength(200)
  note: string;
}
