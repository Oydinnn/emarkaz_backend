import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";

export class BranchOwnerDto {
    @ApiProperty()
    @IsBoolean()
    value: boolean;
}
