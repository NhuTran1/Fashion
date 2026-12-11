import type { IncomingMessage } from 'node:http';
import {
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Param,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { requireSessionCredentials } from '../auth/session-http';
import { hasUserRole } from '../users/user-role.policy';
import { adminCatalogId } from './admin-catalog.service';
import { CatalogPageQuery } from './product-list.query';
import { WishlistService } from './wishlist.service';

@Controller('wishlist')
export class WishlistController {
  constructor(
    private readonly auth: AuthService,
    private readonly wishlist: WishlistService,
  ) {}

  /** Liệt kê sản phẩm đã lưu của Customer hiện tại. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() request: IncomingMessage,
    @Query() query: CatalogPageQuery,
  ) {
    return this.wishlist.list(await this.customerId(request, 'read'), query);
  }

  /** Trả trạng thái yêu thích cho nút lưu ở trang sản phẩm. */
  @Get(':productId')
  @Header('Cache-Control', 'no-store')
  async isSaved(
    @Req() request: IncomingMessage,
    @Param('productId') productId: string,
  ) {
    return this.wishlist.isSaved(
      await this.customerId(request, 'read'),
      adminCatalogId(productId),
    );
  }

  /** Lưu sản phẩm với quyền ghi tại phiên Customer. */
  @Put(':productId')
  @Header('Cache-Control', 'no-store')
  async save(
    @Req() request: IncomingMessage,
    @Param('productId') productId: string,
  ) {
    return this.wishlist.save(
      await this.customerId(request, 'write'),
      adminCatalogId(productId),
    );
  }

  /** Xóa mục đã lưu với quyền ghi tại phiên Customer. */
  @Delete(':productId')
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  async remove(
    @Req() request: IncomingMessage,
    @Param('productId') productId: string,
  ) {
    await this.wishlist.remove(
      await this.customerId(request, 'write'),
      adminCatalogId(productId),
    );
  }

  /** Ràng buộc mọi thao tác với tài khoản Customer và phiên hiện hành. */
  private async customerId(request: IncomingMessage, mode: 'read' | 'write') {
    const { token, channel } = requireSessionCredentials(request, mode);
    const session = await this.auth.requireActiveSession(token, channel);
    if (!hasUserRole(session.user, 'CUSTOMER')) throw new ForbiddenException();
    return session.userId;
  }
}
