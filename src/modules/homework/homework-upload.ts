import { BadRequestException } from "@nestjs/common";
import { diskStorage } from "multer";
import { extname } from "path";

/** Uyga vazifaga biriktiriladigan fayl: faqat rasm, PDF va Word; ko'pi bilan 10 MB. Video — YouTube havolasi orqali */
export const HOMEWORK_FILE_MAX_MB = 10;

const ALLOWED: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
};

export const homeworkUploadOptions = {
  storage: diskStorage({
    destination: "./src/uploads/files",
    filename: (_req, file, cb) => {
      const ext = ALLOWED[file.mimetype] ?? (extname(file.originalname || "").toLowerCase() || "");
      cb(null, `${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: HOMEWORK_FILE_MAX_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED[file.mimetype]) return cb(null, true);
    const msg = file.mimetype.startsWith("video/")
      ? "Video biriktirib bo'lmaydi. Videoni YouTube'ga yuklab, havolasini vazifa matniga yoki \"Videolar\" bo'limiga qo'ying"
      : `Faqat rasm (JPG, PNG), PDF yoki Word fayl biriktiriladi (ko'pi bilan ${HOMEWORK_FILE_MAX_MB} MB)`;
    cb(new BadRequestException(msg), false);
  },
};
