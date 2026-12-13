import type { IncomingMessage } from 'node:http';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpException,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { requireJson, requireSessionCredentials } from '../auth/session-http';
import { hasUserRole } from '../users/user-role.policy';
import { CatalogService } from './catalog.service';
import {
  ShopChatDto,
  ShopSearchQuery,
  SizeAdviceDto,
} from './shop-assistant.dto';
import { ShopAssistantService } from './shop-assistant.service';

@Controller('shopping')
export class ShopAssistantController {
  private quota = { until: 0, total: 0, byCustomer: new Map<bigint, number>() };

  private guestQuota = { until: 0, total: 0, byIp: new Map<string, number>() };

  constructor(
    private readonly auth: AuthService,
    private readonly catalog: CatalogService,
    private readonly assistant: ShopAssistantService,
  ) {}

  /** Gợi ý cụm tìm theo tên hoặc SKU đang hiển thị. */
  @Get('suggestions')
  suggestions(@Query() { q }: ShopSearchQuery) {
    return this.catalog.suggestions(q ?? '');
  }

  /** Liệt kê hàng còn tồn đã có giao dịch giao thành công. */
  @Get('best-sellers')
  bestSellers() {
    return this.assistant.recommendations(undefined, true);
  }

  /** Gợi ý riêng cho Customer đã đăng nhập. */
  @Get('for-you')
  @Header('Cache-Control', 'no-store')
  async forYou(@Req() request: IncomingMessage) {
    return this.assistant.recommendations(
      await this.customerId(request, 'read'),
    );
  }

  /** Kiểm tra CSRF hoặc bearer trước khi gửi lượt tư vấn có thể phát sinh chi phí. */
  @Post('chat')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async chat(
    @Req() request: IncomingMessage,
    @Body() { message, context }: ShopChatDto,
  ) {
    requireJson(request);
    const userId = await this.customerId(request, 'write');
    const now = Date.now();
    if (this.quota.until <= now)
      this.quota = { until: now + 60_000, total: 0, byCustomer: new Map() };
    const used = this.quota.byCustomer.get(userId) ?? 0;
    if (used >= 6 || this.quota.total >= 80)
      throw new HttpException(
        'Trợ lý đang nhận nhiều câu hỏi. Thử lại sau một phút.',
        429,
      );
    this.quota.byCustomer.set(userId, used + 1);
    this.quota.total++;
    return this.assistant.chat(message, context);
  }

  /** Cho khách lướt catalog trong chat với hạn mức riêng và không gọi Groq. */
  @Post('catalog-chat')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  catalogChat(
    @Req() request: IncomingMessage,
    @Body() { message, context }: ShopChatDto,
  ) {
    requireJson(request);
    const now = Date.now();
    if (this.guestQuota.until <= now)
      this.guestQuota = { until: now + 60_000, total: 0, byIp: new Map() };
    const ip = request.socket.remoteAddress ?? 'unknown';
    const used = this.guestQuota.byIp.get(ip) ?? 0;
    if (used >= 12 || this.guestQuota.total >= 80)
      throw new HttpException(
        'Trợ lý đang bận. Bạn có thể tìm trực tiếp trong danh mục.',
        429,
      );
    this.guestQuota.byIp.set(ip, used + 1);
    this.guestQuota.total++;
    return this.assistant.chat(message, context, false);
  }

  /** So khớp số đo với bảng size của sản phẩm, không ghi hoặc chuyển tiếp số đo. */
  @Post('size')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async size(@Req() request: IncomingMessage, @Body() input: SizeAdviceDto) {
    requireJson(request);
    const product = await this.catalog.getProduct(input.productId);
    const sizes = product.variants
      .filter((variant) => variant.stockQuantity > 0)
      .map((variant) => variant.size);
    return this.assistant.sizeAdvice(product.sizeGuide, sizes, input);
  }

  private async customerId(request: IncomingMessage, mode: 'read' | 'write') {
    const { token, channel } = requireSessionCredentials(request, mode);
    const session = await this.auth.requireActiveSession(token, channel);
    if (!hasUserRole(session.user, 'CUSTOMER')) throw new ForbiddenException();
    return session.userId;
  }
}
