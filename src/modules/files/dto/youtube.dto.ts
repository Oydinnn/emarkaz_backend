import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsString, MaxLength, MinLength } from "class-validator";

export class YoutubeVideoDto {
  @ApiProperty({ example: 5 })
  @Type(() => Number)
  @IsInt()
  group_id: number;

  @ApiProperty({ example: 120 })
  @Type(() => Number)
  @IsInt()
  lesson_id: number;

  @ApiProperty({ example: "https://youtu.be/dQw4w9WgXcQ" })
  @IsString()
  @MaxLength(300)
  url: string;

  @ApiProperty({ example: "1-dars: Kirish" })
  @IsString()
  @MinLength(2, { message: "Video nomini yozing" })
  @MaxLength(150)
  title: string;
}
