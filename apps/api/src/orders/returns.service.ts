import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { Prisma } from '../generated/prisma/client';
import type { CatalogPageQuery } from '../catalog/product-list.query';
import { parseOrderId } from './order-query.dto';
import type { CreateReturnDto, UpdateReturnDto } from './returns.dto';

const includeLine = {
  orderItem: {
    select: {
      orderId: true,
      nameSnapshot: true,
      skuSnapshot: true,
      quantity: true,
    },
  },
} satisfies Prisma.ReturnRequestInclude;

function publicReturn(
  row: Prisma.ReturnRequestGetPayload<{ include: typeof includeLine }>,
) {
  return {
    id: row.id.toString(),
    itemId: row.orderItemId.toString(),
    orderId: row.orderItem.orderId.toString(),
    productName: row.orderItem.nameSnapshot,
    sku: row.orderItem.skuSnapshot,
    quantity: row.orderItem.quantity,
    kind: row.kind,
    status: row.status,
    reason: row.reason,
    note: row.adminNote ?? undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class ReturnsService {
  constructor(private readonly database: DatabaseService) {}

  /** Đọc yêu cầu thuộc đúng đơn và Customer trong phiên. */
  async forOrder(orderId: bigint, userId: bigint) {
    const order = await this.database.client.order.findUnique({
      where: { id: orderId, userId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException();
    const rows = await this.database.client.returnRequest.findMany({
      where: { orderItem: { orderId, order: { userId } } },
      include: includeLine,
      orderBy: { id: 'desc' },
    });
    return rows.map(publicReturn);
  }

  /** Nhận một yêu cầu cho mỗi dòng hàng đã giao của chủ đơn. */
  async create(orderId: bigint, userId: bigint, input: CreateReturnDto) {
    const id = parseOrderId(input.itemId);
    const reason = input.reason.trim();
    if (reason.length < 5)
      throw new BadRequestException('Hãy nhập lý do từ 5 ký tự.');
    const line = await this.database.client.orderItem.findFirst({
      where: { id, orderId, order: { userId } },
      select: { order: { select: { status: true } } },
    });
    if (!line) throw new NotFoundException();
    if (line.order.status !== 'DELIVERED')
      throw new ConflictException('Chỉ yêu cầu đổi trả đơn đã giao.');
    try {
      return publicReturn(
        await this.database.client.returnRequest.create({
          data: { orderItemId: id, kind: input.kind, reason },
          include: includeLine,
        }),
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException('Dòng hàng này đã có yêu cầu đổi trả.');
      throw error;
    }
  }

  /** Phân trang yêu cầu của cửa hàng cho Admin. */
  async list({ page, pageSize }: CatalogPageQuery) {
    const db = this.database.client;
    const total = await db.returnRequest.count();
    const skip = (page - 1) * pageSize;
    const rows =
      skip >= total
        ? []
        : await db.returnRequest.findMany({
            skip,
            take: pageSize,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            include: includeLine,
          });
    return { items: rows.map(publicReturn), page, pageSize, total };
  }

  /** Chuyển trạng thái theo thứ tự nghiệp vụ và ghi nhật ký trong cùng giao dịch. */
  async update(id: bigint, actorUserId: bigint, input: UpdateReturnDto) {
    const expected = input.status === 'RECEIVED' ? 'APPROVED' : 'REQUESTED';
    const note = input.note?.trim();
    if (input.status === 'REJECTED' && !note)
      throw new BadRequestException('Nhập lý do từ chối.');
    return this.database.client.$transaction(async (tx) => {
      const updated = await tx.returnRequest.updateMany({
        where: { id, status: expected },
        data: { status: input.status, ...(note ? { adminNote: note } : {}) },
      });
      const row = await tx.returnRequest.findUnique({
        where: { id },
        include: includeLine,
      });
      if (!row) throw new NotFoundException();
      if (!updated.count)
        throw new ConflictException(
          'Yêu cầu đã đổi trạng thái. Tải lại để kiểm tra.',
        );
      await tx.adminAuditLog.create({
        data: {
          actorUserId,
          action: input.status,
          targetType: 'RETURN_REQUEST',
          targetId: id,
        },
      });
      return publicReturn(row);
    });
  }
}
