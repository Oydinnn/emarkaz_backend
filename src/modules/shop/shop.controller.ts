import {
  Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UnsupportedMediaTypeException,
  UploadedFile, UseGuards, UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiConsumes, ApiOperation } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { diskStorage } from "multer";
import { AuthGuard } from "src/common/guards/jwt-auth.guard";
import { RolesGuard } from "src/common/guards/role.guard";
import { Roles } from "src/common/decorators/role";
import { CancelOrderDto, OrderDto, ShopItemDto } from "./dto/shop.dto";
import { ShopService, ownerOf } from "./shop.service";

// Mahsulot rasmi: talaba rasmlari bilan bir joyga (src/uploads)
const photoUpload = FileInterceptor("photo", {
  storage: diskStorage({
    destination: "./src/uploads",
    filename: (req, file, cb) => cb(null, `shop_${Date.now()}.${file.mimetype.split("/")[1]}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!["png", "jpg", "jpeg", "webp"].includes(file.mimetype.split("/")[1])) {
      return cb(new UnsupportedMediaTypeException("Faqat PNG, JPG yoki WEBP rasm"), false);
    }
    cb(null, true);
  },
});

@ApiBearerAuth()
@Controller("shop")
export class ShopController {
  constructor(private shop: ShopService) {}

  // ───────── Talaba va ustoz ─────────
  @ApiOperation({ summary: `Do'kon mahsulotlari ${Role.STUDENT}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT, Role.TEACHER)
  @Get("items")
  items(@Req() req) {
    return this.shop.items(ownerOf(req.user));
  }

  @ApiOperation({ summary: `Mening buyurtmalarim ${Role.STUDENT}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT, Role.TEACHER)
  @Get("my-orders")
  myOrders(@Req() req) {
    return this.shop.myOrders(ownerOf(req.user));
  }

  @ApiOperation({ summary: `Sotib olish ${Role.STUDENT}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT, Role.TEACHER)
  @Post("orders")
  order(@Body() dto: OrderDto, @Req() req) {
    return this.shop.order(ownerOf(req.user), dto.item_id, req.user);
  }

  @ApiOperation({ summary: `O'z buyurtmasini bekor qilish ${Role.STUDENT}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.STUDENT, Role.TEACHER)
  @Patch("my-orders/:id/cancel")
  cancelMine(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.shop.cancelMine(ownerOf(req.user), id, req.user);
  }

  // ───────── Admin ─────────
  @ApiOperation({ summary: `Mahsulotlar (yashirinlari bilan) ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("admin/items")
  adminItems() {
    return this.shop.adminItems();
  }

  @ApiOperation({ summary: `Mahsulot qo'shish ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @ApiConsumes("multipart/form-data")
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @UseInterceptors(photoUpload)
  @Post("admin/items")
  createItem(@Body() dto: ShopItemDto, @Req() req, @UploadedFile() file?: Express.Multer.File) {
    return this.shop.createItem(dto, file?.filename, req.user);
  }

  @ApiOperation({ summary: `Mahsulotni tahrirlash ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @ApiConsumes("multipart/form-data")
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @UseInterceptors(photoUpload)
  @Patch("admin/items/:id")
  updateItem(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: ShopItemDto,
    @Req() req,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.shop.updateItem(id, dto, file?.filename, req.user);
  }

  @ApiOperation({ summary: `Buyurtmalar ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("admin/orders")
  adminOrders(@Query("status") status?: string) {
    return this.shop.adminOrders(status);
  }

  @ApiOperation({ summary: `Kutilayotgan buyurtmalar soni ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Get("admin/pending-count")
  pendingCount() {
    return this.shop.pendingCount();
  }

  @ApiOperation({ summary: `Berildi deb belgilash ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch("admin/orders/:id/deliver")
  deliver(@Param("id", ParseIntPipe) id: number, @Req() req) {
    return this.shop.deliver(id, req.user);
  }

  @ApiOperation({ summary: `Buyurtmani bekor qilish (bonus qaytadi) ${Role.SUPERADMIN}, ${Role.ADMIN}` })
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(Role.SUPERADMIN, Role.ADMIN)
  @Patch("admin/orders/:id/cancel")
  adminCancel(@Param("id", ParseIntPipe) id: number, @Body() dto: CancelOrderDto, @Req() req) {
    return this.shop.adminCancel(id, dto.reason, req.user);
  }
}
