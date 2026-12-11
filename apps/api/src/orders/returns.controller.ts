import type { IncomingMessage } from 'node:http';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { requireJson, requireSessionCredentials } from '../auth/session-http';
import {
  AdminWebGuard,
  type AdminWebRequest,
} from '../catalog/admin-web.guard';
import { CatalogPageQuery } from '../catalog/product-list.query';
import { hasUserRole } from '../users/user-role.policy';
import { parseOrderId } from './order-query.dto';
import { CreateReturnDto, UpdateReturnDto } from './returns.dto';
import { ReturnsService } from './returns.service';

@Controller('orders/:orderId/returns')
export class ReturnsController {
  constructor(
    private readonly auth: AuthService,
    private readonly returns: ReturnsService,
  ) {}

  /** Đọc yêu cầu đổi trả của đơn thuộc Customer hiện tại. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() request: IncomingMessage,
    @Param('orderId') orderId: string,
  ) {
    return this.returns.forOrder(
      parseOrderId(orderId),
      await this.customer(request, 'read'),
    );
  }

  /** Tạo yêu cầu cho đúng dòng hàng của đơn đã giao. */
  @Post()
  async create(
    @Req() request: IncomingMessage,
    @Param('orderId') orderId: string,
    @Body() input: CreateReturnDto,
  ) {
    requireJson(request);
    return this.returns.create(
      parseOrderId(orderId),
      await this.customer(request, 'write'),
      input,
    );
  }

  private async customer(request: IncomingMessage, mode: 'read' | 'write') {
    const { token, channel } = requireSessionCredentials(request, mode);
    const session = await this.auth.requireActiveSession(token, channel);
    if (!hasUserRole(session.user, 'CUSTOMER')) throw new ForbiddenException();
    return session.userId;
  }
}

@Controller('admin/returns')
@UseGuards(AdminWebGuard)
export class AdminReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  /** Đọc danh sách yêu cầu theo trang cho quản trị. */
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() query: CatalogPageQuery) {
    return this.returns.list(query);
  }

  /** Duyệt, từ chối hoặc xác nhận đã nhận lại sản phẩm. */
  @Patch(':id')
  update(
    @Req() request: AdminWebRequest,
    @Param('id') id: string,
    @Body() input: UpdateReturnDto,
  ) {
    requireJson(request);
    return this.returns.update(parseOrderId(id), request.adminUserId, input);
  }
}
