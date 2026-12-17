import { Global, Module } from "@nestjs/common";
import { TelegramService } from "./telegram.service";
import { TelegramBotService } from "./telegram-bot.service";
import { TelegramNotifyService } from "./telegram-notify.service";

/** Bitta bot butun tizim uchun. Global: tinglovchi (polling) faqat bitta nusxada ishlaydi. */
@Global()
@Module({
  providers: [TelegramService, TelegramBotService, TelegramNotifyService],
  exports: [TelegramService, TelegramBotService, TelegramNotifyService],
})
export class TelegramModule {}
