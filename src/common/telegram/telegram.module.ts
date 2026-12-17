import { Global, Module } from "@nestjs/common";
import { TelegramService } from "./telegram.service";
import { TelegramBotService } from "./telegram-bot.service";

/** Bitta bot butun tizim uchun. Global: tinglovchi (polling) faqat bitta nusxada ishlaydi. */
@Global()
@Module({
  providers: [TelegramService, TelegramBotService],
  exports: [TelegramService, TelegramBotService],
})
export class TelegramModule {}
