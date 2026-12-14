import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsNotEmpty, IsString, Matches, MaxLength } from "class-validator";

export class CreateAttendanceCommentDto {
    @ApiProperty()
    @IsInt()
    group_id: number

    @ApiProperty()
    @IsInt()
    student_id: number

    @ApiProperty({ example: "2026-12-07" })
    @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: "Sana YYYY-MM-DD formatida bo'lishi kerak" })
    date: string

    @ApiProperty({ example: "Telefon qildik, ko'tarmadi" })
    @IsString()
    @IsNotEmpty()
    @MaxLength(500)
    text: string
}
