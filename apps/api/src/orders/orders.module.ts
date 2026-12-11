import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CartModule } from '../cart/cart.module';
import { CatalogModule } from '../catalog/catalog.module';
import { DatabaseModule } from '../database/database.module';
import { AdminOrdersController } from './admin-orders.controller';
import { CheckoutService } from './checkout.service';
import { OrderSnapshotService } from './order-snapshot.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import {
  AdminReturnsController,
  ReturnsController,
} from './returns.controller';
import { ReturnsService } from './returns.service';

@Module({
  imports: [AuthModule, CartModule, CatalogModule, DatabaseModule],
  controllers: [
    OrdersController,
    AdminOrdersController,
    ReturnsController,
    AdminReturnsController,
  ],
  providers: [
    CheckoutService,
    OrderSnapshotService,
    OrdersService,
    ReturnsService,
  ],
})
export class OrdersModule {}
