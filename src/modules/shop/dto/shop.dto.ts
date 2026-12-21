import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength, ValidateIf } from "class-validator";

/** multipart/form-data da raqam va boolean matn bo'lib keladi */
const toInt = ({ value }: { value: any }) =>
  value === "" || value === null || value === "null" || value === undefined ? null : Number(value);
const toBool = ({ value }: { value: any }) => (value === true || value === "true" ? true : value === false || value === "false" ? false : value);

export class ShopItemDto {
  @ApiProperty({ example: "Ruchka" })
  @IsString()
  @MinLength(2, { message: "Nomi kamida 2 ta belgi" })
  @MaxLength(80)
  name: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiProperty({ example: 1000 })
  @Transform(toInt)
  @IsInt({ message: "Narx butun son bo'lsin" })
  @Min(1, { message: "Narx kamida 1" })
  price: number;

  @ApiProperty({ required: false, nullable: true, description: "Bo'sh — cheklanmagan" })
  @Transform(toInt)
  @ValidateIf((o) => o.stock !== null && o.stock !== undefined)
  @IsInt({ message: "Soni butun son bo'lsin" })
  @Min(0, { message: "Soni manfiy bo'lmaydi" })
  stock?: number | null;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  is_active?: boolean;

  @ApiProperty({ required: false, enum: ["STUDENT", "TEACHER", "ALL"], default: "STUDENT" })
  @IsOptional()
  @IsIn(["STUDENT", "TEACHER", "ALL"], { message: "Kimlar uchun: STUDENT, TEACHER yoki ALL" })
  audience?: "STUDENT" | "TEACHER" | "ALL";
}

export class OrderDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  item_id: number;
}

export class CancelOrderDto {
  @ApiProperty({ example: "Mahsulot tugadi" })
  @IsString()
  @MinLength(3, { message: "Sabab kamida 3 ta belgi" })
  @MaxLength(200)
  reason: string;
}
