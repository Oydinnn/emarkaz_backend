import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { Transform } from "class-transformer"
import { IsDateString, IsOptional, IsString, Matches, MinLength } from "class-validator"
import { IsValidBirthDate } from "src/common/validators/birth-date.validator"
import { UsernameField } from "src/common/utills/username"
import { IsUzPhone } from "src/common/validators/uz-phone";


export class CreateTeacherDto {
    @ApiProperty()
    @IsString()
    full_name: string
    
    @UsernameField()
    username: string

    // Parolni admin o'zi belgilaydi
    @ApiProperty({ example: "Teacher123" })
    @IsString()
    @MinLength(6, { message: "Parol kamida 6 ta belgidan iborat bo'lishi kerak" })
    password: string

    // @ApiProperty()
    // @Matches(/^998(50|90|91|93|94|95|97|98|99|20|77|33|88|71|78|70|55|87|25)\d{7}$/,{
    //     message: `Telefon raqam noto'g'ri formatda`,
    // })
    // phone: string

     @ApiProperty()
    @IsUzPhone()
    phone: string

    @ApiPropertyOptional({ example: "2000-01-31" })
    @IsOptional()
    @IsDateString()
    @IsValidBirthDate(16, 100)
    birth_date?: string

    @ApiProperty()
    @IsString()
    address: string

    @ApiProperty({type: [Number], example: [1, 2]})
    @IsOptional()
    @Transform(({ value}) =>{
        if(!value) return []
        if(typeof(value) === 'string'){
            return value.split(',').map((v) =>Number(v.trim()))
        }
        if(Array.isArray(value)){
            return value.map((v) => Number(v))
        }
        return[]
    },{toClassOnly:true})
    groups?: number[]

}
