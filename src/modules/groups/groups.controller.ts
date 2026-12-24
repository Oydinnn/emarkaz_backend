import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { GroupsService } from "./groups.service";
import { CreateGroupDto } from "./dto/create.dto";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { GroupStatus, Role } from "@prisma/client";
import { ApiBearerAuth, ApiOperation, ApiQuery } from "@nestjs/swagger";
import { filterDto } from "./dto/search";
import { UpdateGroupDto } from "./dto/update.dto";
import { ArchiveStudentDto, JoinedAtDto, RestoreStudentDto, TelegramChatDto, TransferStudentDto } from "./dto/archive.dto";
import { CreateLessonDto } from "../lessons/dto/create.lesson.dto";

@ApiBearerAuth()
@Controller("groups")
export class GroupsController {
  constructor(private readonly groupService: GroupsService) {}


  @ApiOperation({
    summary:`${Role.STUDENT}`
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT)
  @Get(":groupId/lessonss")
  getLessonsByGroupId(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Req() req: Request
  ){
    return this.groupService.getLessonsByGroupId(groupId, req['user'].id)
  }





  @ApiOperation({
    summary: `${Role.STUDENT}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT)
  @Get(":groupId/lessonId/all")
  getLessons(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Req() req: Request
  ){
    return this.groupService.getLessons(groupId, req['user'].id)
  }




  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("one/students/:groupId")
  getGroupOne(@Param("groupId", ParseIntPipe) groupId: number) {
    return this.groupService.getGroupOne(groupId);
  }



  

  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("all")
  getAllGroups(@Query() search: filterDto) {
    return this.groupService.getAllGroups(search);
  }


  @ApiOperation({ summary: `Kunlik dars jadvali ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @ApiQuery({ name: "date", required: false, type: String, description: "YYYY-MM-DD" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("day-schedule")
  getDaySchedule(@Query("date") date?: string) {
    return this.groupService.getDaySchedule(date);
  }

  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get(":groupId")
  getGroupById(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Req() req,
  ){
    return this.groupService.getGroupById(groupId, req.user)
  }




  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Post()
  createGroup(@Body() payload: CreateGroupDto) {
    return this.groupService.createGroup(payload);
  }

  // / ── UPDATE ──────────────────────────────────────────────
  @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch(":id")
  updateGroup(
    @Param("id", ParseIntPipe) id: number,
    @Body() payload: UpdateGroupDto,
  ) {
    return this.groupService.updateGroup(id, payload);
  }

  // groups.controller.ts
  
  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch(":id/status")
  toggleStatus(
    @Param("id", ParseIntPipe) id: number,
    @Body("status") status: GroupStatus,
    @Body("force") force?: boolean,
  ) {
    return this.groupService.toggleStatus(id, status, force === true);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — guruh arxivi (chiqarilgan talabalar)` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get(":id/archive")
  getArchive(@Param("id", ParseIntPipe) id: number) {
    return this.groupService.getArchive(id);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — talabani arxivga o'tkazish` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch(":id/students/:studentId/archive")
  archiveStudent(
    @Param("id", ParseIntPipe) id: number,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Body() payload: ArchiveStudentDto,
    @Req() req: any,
  ) {
    return this.groupService.archiveStudent(id, studentId, payload.reason, req.user);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — talabaning guruhga qo'shilgan sanasi` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch(":id/students/:studentId/joined")
  setJoinedAt(
    @Param("id", ParseIntPipe) id: number,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Body() payload: JoinedAtDto,
    @Req() req: any,
  ) {
    return this.groupService.setJoinedAt(id, studentId, payload.date, req.user);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — arxivdagi talabani qaytarish` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch(":id/students/:studentId/restore")
  restoreStudent(
    @Param("id", ParseIntPipe) id: number,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Body() payload: RestoreStudentDto,
    @Req() req: any,
  ) {
    return this.groupService.restoreStudent(id, studentId, req.user, payload?.force === true);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — boshqa guruhga o'tkazish rejasi` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get(":id/students/:studentId/transfer-preview")
  transferPreview(
    @Param("id", ParseIntPipe) id: number,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Query("to_group_id", ParseIntPipe) toGroupId: number,
  ) {
    return this.groupService.transferPreview(id, studentId, toGroupId);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — talabani boshqa guruhga o'tkazish` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Post(":id/students/:studentId/transfer")
  transferStudent(
    @Param("id", ParseIntPipe) id: number,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Body() payload: TransferStudentDto,
    @Req() req: any,
  ) {
    return this.groupService.transferStudent(id, studentId, payload.to_group_id, req.user, payload.force === true);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — bot qo'shilgan Telegram chatlari` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get(":id/telegram/chats")
  getTelegramChats(@Param("id", ParseIntPipe) id: number) {
    return this.groupService.getTelegramChats(id);
  }

  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN} — guruhga Telegram chatni ulash/uzish` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch(":id/telegram")
  setTelegramChat(@Param("id", ParseIntPipe) id: number, @Body() payload: TelegramChatDto) {
    return this.groupService.setTelegramChat(id, payload.chat_id ?? null, payload.chat_title ?? null);
  }

  // ── DELETE ──────────────────────────────────────────────
  
  @ApiOperation({ summary: `${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Delete(":id")
  deleteGroup(@Param("id", ParseIntPipe) id: number) {
    return this.groupService.deleteGroup(id);
  }



   @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get(":groupId/schedules")
  getschedules(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Req() req: Request
  ){
    return this.groupService.getSchedules(groupId, req['user'].id, req['user'].role)
  }


  @ApiOperation({
    summary: `journal ${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @ApiQuery({ name: "month", required: false, type: String, description: "YYYY-MM" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get(":groupId/journal")
  getJournal(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Query("month") month: string,
    @Req() req: any,
  ) {
    return this.groupService.getJournal(groupId, month, req.user.id, req.user.role);
  }


  @ApiOperation({ summary: `Paket kurs: qo'shimcha darsni bepul/to'lovli qilish ${Role.ADMIN}, ${Role.TEACHER}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Patch(":groupId/lessons/:lessonId/extra-free")
  setExtraFree(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Param("lessonId", ParseIntPipe) lessonId: number,
    @Body("free") free: boolean,
    @Req() req: any,
  ) {
    return this.groupService.setExtraFree(groupId, lessonId, free === true, req.user);
  }

   @ApiOperation({
    summary: `${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
    @Post(":groupId/lessons")
  createLesson(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Body() payload: CreateLessonDto,
    @Query("date") date: string,
    @Req() req: any,
  ) {
    return this.groupService.createLesson(groupId, payload, date, req.user);
  }


  @ApiOperation({
    summary: ` getLessonByDate ${Role.SUPERADMIN}, ${Role.ADMIN}, ${Role.TEACHER}`,
  })
  @ApiQuery({ name: "date", required: true, type: String, description: "YYYY-MM-DD format" })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN, Role.TEACHER)
  @Get(":groupId/lessons")
  getLessonByDate(
    @Param("groupId", ParseIntPipe) groupId: number,
    @Query("date") date: string,
    @Req() req: any,
  ){
    return this.groupService.getLessonByDate(groupId, date, req.user)
  }




}