import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { ValidationPipe } from "@nestjs/common";
import { NestExpressApplication } from "@nestjs/platform-express";
import { join } from "path";
import { NextFunction, Request, Response } from "express";
import { tenantStorage } from "./common/tenant/tenant.context";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set("trust proxy", 1);

  // ✅ Har bir so'rov uchun alohida tenant konteksti (guard keyin setTenant bilan to'ldiradi)
  app.use((req: Request, res: Response, next: NextFunction) => {
    tenantStorage.run({ tenant: { mode: "none" } }, () => next());
  });

  // console.log("__dirname:", __dirname);
  // console.log("uploads path:", join(__dirname, "..", "..", "src", "uploads"));
  app.useStaticAssets(join(__dirname,  "..", "..", "src", "uploads"), {
    prefix: "/uploads/",
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true, 
      whitelist: true,
    }),
  );

  // ✅ CORS ni to'g'ri yoqish
  app.enableCors({
    origin: [ 
      "http://localhost:5173", // Frontend manzili
      'https://crmfrontendn26.netlify.app', 
      'https://educrmplatform.netlify.app',
      'https://educrmplatform.uz',        // ← qo'shish
      'https://www.educrmplatform.uz', 
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"],
    credentials: true,
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Accept",
      "X-Requested-With",
      "X-Branch-Id", // ✅ SUPERADMIN filial tanlashi uchun
    ],
    maxAge: 86400,
  });

  app.setGlobalPrefix("api/v1");

  const config = new DocumentBuilder()
    .setTitle("CRM N26 group")
    .addBearerAuth()
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("swagger", app, documentFactory, {
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();