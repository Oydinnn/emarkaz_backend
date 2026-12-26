import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { HomeworkService } from "./homework.service";
import { HomeworkStatsService } from "./homework-stats.service";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
} from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";
import { homeworkUploadOptions } from "./homework-upload";
import { CreateHomeworkDto, UpdateHomeworkDto } from "./dto/create.dto";
import { HomeworkStatus, Role } from "@prisma/client";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { HomeworkResultDto } from "./dto/homework.result.dto";

@ApiBearerAuth()
@Controller()
export class HomeworkController {
  constructor(
    private readonly homeworkService: HomeworkService,
    private readonly stats: HomeworkStatsService,
  ) {}

  @ApiOperation({ summary: `Tekshirilmagan javoblar (ustoz — o'z guruhlari) ${Role.ADMIN}, ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get("homework/pending-summary")
  pendingSummary(@Req() req: Request) {
    return this.stats.pendingSummary(req["user"]);
  }

  @ApiOperation({ summary: `Uy vazifa hisoboti (oy bo'yicha) ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("homework/report")
  report(@Query("month") month?: string) {
    return this.stats.report(month);
  }

  @ApiOperation({
    summary: `${Role.STUDENT}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT)
  @Get("homework/own/:lessonId")
  getOwnHomework(
    @Param("lessonId", ParseIntPipe) lessonId: number,
    @Req() req: Request,
  ) {
    return this.homeworkService.getOwnHomework(lessonId, req["user"]);
  }


  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get("group/:groupId/homework/:homeworkId/results")
  @ApiQuery({ name: "status", enum: HomeworkStatus, required: false })
  getHomeworkResults(
    @Query("status") status: HomeworkStatus,
    @Param("groupId", ParseIntPipe) groupId: number,
    @Param("homeworkId", ParseIntPipe) homeworkId: number,
  ) {
    return this.homeworkService.getHomeworkResults(groupId,homeworkId, status);
  } 



    @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get("group/:groupId/homework/:homeworkId/results/:studentId")
  @ApiQuery({ name: "status", enum: HomeworkStatus, required: false })
  getGroupHomeworkStudentResult(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Param("homeworkId", ParseIntPipe) homeworkId: number,
    @Param("studentId", ParseIntPipe) studentId: number,
  ) {
    return this.homeworkService.getGroupHomeworkStudentResult(groupId,homeworkId, studentId);
  } 




  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("homework/all")
  getAllHomework() {
    return this.homeworkService.getAllHomework();
  }

  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        lesson_id: { type: "number" },
        group_id: { type: "number" },
        file: { type: "string", format: "binary" },
        title: { type: "string" },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor("file", homeworkUploadOptions),
  )
  @Post("homework")
  createHomework(
    @Req() req: Request,
    @Body() payload: CreateHomeworkDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.homeworkService.createHomework(
      payload,
      req["user"],
      file?.filename,
    );
  }

  
  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Post("group/:groupId/homework/:homeworkId/check")
  checkHomeworkResult (
    @Param("groupId", ParseIntPipe) groupId: number,
    @Param("homeworkId", ParseIntPipe) homeworkId: number,
    @Body() payload: HomeworkResultDto,
    @Req() req: Request
  ){
    return this.homeworkService.checkHomeworkResult(groupId, homeworkId, payload, req['user'])
  }



  
  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get("homework/group/:groupId")
  getGroupHomework(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Req() req: Request,
  ) {
    return this.homeworkService.getGroupHomework(groupId, req["user"]);
  }

  @ApiOperation({ summary: `Uyga vazifani tahrirlash (matn, fayl, muddat) ${Role.ADMIN}, ${Role.TEACHER}` })
  @ApiConsumes("multipart/form-data")
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @UseInterceptors(
    FileInterceptor("file", homeworkUploadOptions),
  )
  @Patch("homework/:homeworkId")
  updateHomework(
    @Param("homeworkId", ParseIntPipe) homeworkId: number,
    @Body() payload: UpdateHomeworkDto,
    @Req() req: Request,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.homeworkService.updateHomework(homeworkId, payload, req["user"], file?.filename);
  }

  @ApiOperation({ summary: `Uyga vazifani o'chirish (javob yo'q bo'lsa) ${Role.ADMIN}, ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Delete("homework/:homeworkId")
  deleteHomework(@Param("homeworkId", ParseIntPipe) homeworkId: number, @Req() req: Request) {
    return this.homeworkService.deleteHomework(homeworkId, req["user"]);
  }

}
