import {
  Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UnsupportedMediaTypeException,
  UploadedFile, UseGuards, UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiConsumes, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { diskStorage } from "multer";
import { extname } from "path";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { ExamDto, GradesDto, ReturnDto, SubmitDto } from "./dto/exam.dto";
import { ExamsService } from "./exams.service";

const ALLOWED = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".zip", ".rar", ".png", ".jpg", ".jpeg", ".webp"];

// Javob fayli: src/uploads (statik /uploads orqali ochiladi)
const answerUpload = FileInterceptor("file", {
  storage: diskStorage({
    destination: "./src/uploads",
    filename: (req, file, cb) => cb(null, `exam_${Date.now()}_${Math.round(Math.random() * 1e6)}${extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED.includes(extname(file.originalname).toLowerCase())) {
      return cb(new UnsupportedMediaTypeException("Fayl turi: PDF, Word, Excel, PowerPoint, rasm yoki ZIP"), false);
    }
    cb(null, true);
  },
});

const STAFF = [Role.SUPERADMIN, Role.ADMIN, Role.TEACHER];

@ApiBearerAuth()
@Controller("exams")
export class ExamsController {
  constructor(private exams: ExamsService) {}

  // ───────── Talaba ─────────
  @ApiOperation({ summary: `Guruhdagi imtihonlarim ${Role.STUDENT}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT)
  @Get("my")
  my(@Req() req, @Query("group_id", ParseIntPipe) groupId: number) {
    return this.exams.myExams(req.user.id, groupId);
  }

  @ApiOperation({ summary: `Onlayn imtihonga javob yuborish ${Role.STUDENT}` })
  @ApiConsumes("multipart/form-data")
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT)
  @UseInterceptors(answerUpload)
  @Post(":id/submit")
  submit(@Param("id", ParseIntPipe) id: number, @Body() dto: SubmitDto, @Req() req, @UploadedFile() file?: Express.Multer.File) {
    return this.exams.submit(req.user.id, id, dto, file?.filename, req.user);
  }

  // ───────── Ustoz / admin ─────────
  @ApiOperation({ summary: "Guruh imtihonlari" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(...STAFF)
  @Get("group/:groupId")
  list(@Param("groupId", ParseIntPipe) groupId: number, @Req() req) {
    return this.exams.listForGroup(groupId, req.user);
  }

  @ApiOperation({ summary: "Imtihon yaratish" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(...STAFF)
  @Post("group/:groupId")
  create(@Param("groupId", ParseIntPipe) groupId: number, @Body() dto: ExamDto, @Req() req) {
    return this.exams.create(groupId, dto, req.user);
  }

  @ApiOperation({ summary: "Imtihon va talabalar natijalari" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(...STAFF)
  @Get(":id")
  detail(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.exams.detail(id, req.user);
  }

  @ApiOperation({ summary: "Imtihonni tahrirlash" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(...STAFF)
  @Patch(":id")
  update(@Param("id", ParseIntPipe) id: number, @Body() dto: ExamDto, @Req() req) {
    return this.exams.update(id, dto, req.user);
  }

  @ApiOperation({ summary: "Imtihonni o'chirish (bonuslari ham olinadi)" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(...STAFF)
  @Delete(":id")
  remove(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.exams.remove(id, req.user);
  }

  @ApiOperation({ summary: "Ball qo'yish (bir nechta talabaga)" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(...STAFF)
  @Post(":id/grades")
  grade(@Param("id", ParseIntPipe) id: number, @Body() dto: GradesDto, @Req() req) {
    return this.exams.grade(id, dto.grades, req.user);
  }

  @ApiOperation({ summary: "Onlayn javobni qayta ishlashga qaytarish" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(...STAFF)
  @Patch(":id/results/:studentId/return")
  returnAnswer(
    @Param("id", ParseIntPipe) id: number,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Body() dto: ReturnDto,
    @Req() req,
  ) {
    return this.exams.returnAnswer(id, studentId, dto.comment, req.user);
  }
}
