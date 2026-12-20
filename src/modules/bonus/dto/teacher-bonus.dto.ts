import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export class TeacherBonusDto {
  @ApiProperty({ example: 4 })
  @IsInt()
  group_id: number;

  @ApiProperty({ example: 12 })
  @IsInt()
  student_id: number;

  @ApiProperty({ example: 50, description: "1..100" })
  @IsInt()
  @Min(1, { message: "Bonus kamida 1" })
  @Max(100, { message: "Ustoz bir martada ko'pi bilan 100 bonus bera oladi" })
  amount: number;

  @ApiProperty({ example: "Darsda faol qatnashdi" })
  @IsString()
  @MinLength(3, { message: "Izoh kamida 3 ta belgi" })
  @MaxLength(150)
  note: string;
}
