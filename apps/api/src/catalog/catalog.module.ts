import { AdminOffersController, OffersController } from './offers.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { AdminCatalogController } from './admin-catalog.controller';
import { AdminCatalogService } from './admin-catalog.service';
import { AdminReportController } from './admin-report.controller';
import { AdminWebGuard } from './admin-web.guard';
import {
  CatalogController,
  PublicCategoriesController,
} from './catalog.controller';
import { CatalogService } from './catalog.service';
import { LocalImageStorage } from './image-storage';
import {
  AdminProductImagesController,
  PublicProductImagesController,
} from './product-images.controller';
import { ProductImagesService } from './product-images.service';
import { WishlistController } from './wishlist.controller';
import { WishlistService } from './wishlist.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { ShopAssistantController } from './shop-assistant.controller';
import { ShopAssistantService } from './shop-assistant.service';
import { GroqService } from './groq.service';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [
    CatalogController,
    OffersController,
    AdminOffersController,
    PublicCategoriesController,
    AdminCatalogController,
    InventoryController,
    AdminProductImagesController,
    PublicProductImagesController,
    WishlistController,
    ShopAssistantController,
    AdminReportController,
  ],
  providers: [
    CatalogService,
    AdminCatalogService,
    AdminWebGuard,
    InventoryService,
    LocalImageStorage,
    ProductImagesService,
    WishlistService,
    ShopAssistantService,
    GroqService,
  ],
  exports: [AdminWebGuard, InventoryService, LocalImageStorage],
})
export class CatalogModule {}
