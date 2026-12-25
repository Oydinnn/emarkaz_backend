import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { currentBranchId } from 'src/common/tenant/tenant.context';
import { unlink } from 'fs/promises';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class FilesService {
    constructor(private readonly prisma:PrismaService){}

    async getFiles(groupId: number){
        const group = await this.prisma.group.findUnique({
            where:{id:groupId}
        })

        if(!group){
            throw new NotFoundException("Guruh topilmadi")
        }

        const videos = await this.prisma.lessonVideo.findMany({
            where:{group_id:groupId},
            select:{
                id:true,
                video_url:true,
                size_mb:true,
                originalname:true,
                created_at:true,  
                lesson:{
                    select:{
                        id:true,
                        topic:true, 
                        created_at:true,
                    }
                }
            }   
        })

        return {
            success:true,
            data:videos
        }
    }

    async uploadFile(groupId: number, lessonId: number, file: Express.Multer.File, originalname?: string) {
        try {
            return await this.doUpload(groupId, lessonId, file, originalname)
        } catch (e) {
            // rad etilsa, multer diskka yozgan faylni o'chiramiz
            if (file?.path) await unlink(file.path).catch(() => {})
            throw e
        }
    }

    // Server diski to'lmasligi uchun yangi videolar faqat YouTube havolasi bilan qo'shiladi.
    // Eski yuklangan videolar ishlashda davom etadi; bu yo'l faqat aniq xabar qaytaradi.
    private async doUpload(_groupId: number, _lessonId: number, _file: Express.Multer.File, _originalname?: string): Promise<never> {
        throw new BadRequestException("Video endi YouTube havolasi orqali qo'shiladi")
    }

    /** YouTube havolasidan 11 belgili video ID ni ajratadi (watch, youtu.be, shorts, embed, live) */
    static youtubeId(url: string): string | null {
        const s = String(url || '').trim()
        const m =
            s.match(/(?:youtube\.com|youtube-nocookie\.com)\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/) ||
            s.match(/youtu\.be\/([A-Za-z0-9_-]{11})/)
        return m ? m[1] : null
    }

    private async assertGroupAccess(groupId: number, user: { id: number; role: Role }) {
        const group = await this.prisma.group.findFirst({
            where: { id: groupId },
            select: { id: true, groupTeachers: { where: { status: 'active' }, select: { teacher_id: true } } },
        })
        if (!group) throw new NotFoundException("Guruh topilmadi")
        if (user.role === Role.TEACHER && !group.groupTeachers.some((g) => g.teacher_id === user.id)) {
            throw new ForbiddenException("Bu guruh sizga biriktirilmagan")
        }
        return group
    }

    async addYoutube(groupId: number, lessonId: number, url: string, title: string, user: { id: number; role: Role }) {
        await this.assertGroupAccess(groupId, user)
        const lesson = await this.prisma.lesson.findFirst({ where: { id: lessonId, group_id: groupId } })
        if (!lesson) throw new NotFoundException("Dars topilmadi")
        const id = FilesService.youtubeId(url)
        if (!id) throw new BadRequestException("YouTube havolasi noto'g'ri. Masalan: https://youtu.be/abc123XYZ_0")
        const name = String(title || '').trim()
        if (name.length < 2) throw new BadRequestException("Video nomini yozing")
        const video = await this.prisma.lessonVideo.create({
            data: {
                lesson_id: lesson.id, group_id: groupId,
                video_url: `https://www.youtube.com/watch?v=${id}`,
                originalname: name.slice(0, 150), size_mb: 0,
            },
        })
        await this.prisma.$raw().auditLog.create({
            data: {
                branch_id: currentBranchId(), actor_id: user.id, actor_role: user.role, action: 'video.add_youtube',
                entity: 'LessonVideo', entity_id: video.id, after: { lesson_id: lesson.id, url: video.video_url, title: name } as any,
            },
        })
        return { success: true, message: "Video qo'shildi", data: video }
    }

    async removeVideo(videoId: number, user: { id: number; role: Role }) {
        const video = await this.prisma.lessonVideo.findFirst({ where: { id: videoId } })
        if (!video) throw new NotFoundException("Video topilmadi")
        await this.assertGroupAccess(video.group_id, user)
        await this.prisma.lessonVideo.delete({ where: { id: videoId } })
        if (!/^https?:\/\//.test(video.video_url)) {
            await unlink(`./src/uploads/files/${video.video_url}`).catch(() => {})
        }
        await this.prisma.$raw().auditLog.create({
            data: {
                branch_id: currentBranchId(), actor_id: user.id, actor_role: user.role, action: 'video.remove',
                entity: 'LessonVideo', entity_id: videoId,
                before: { lesson_id: video.lesson_id, url: video.video_url, title: video.originalname, size_mb: video.size_mb } as any,
            },
        })
        return { success: true, message: "Video o'chirildi" }
    }

}
