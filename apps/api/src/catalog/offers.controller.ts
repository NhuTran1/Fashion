import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsInt, Matches, Max, Min } from 'class-validator';
import { ApiHttpException } from '../api-http.exception';
import { requireJson } from '../auth/session-http';
import { DatabaseService } from '../database/database.service';
import { Prisma } from '../generated/prisma/client';
import { adminCatalogId } from './admin-catalog.service';
import { AdminWebGuard, type AdminWebRequest } from './admin-web.guard';

export const VOUCHER_PATTERN = /^[A-Z0-9-]{3,24}$/;

class OfferInput {
  @Matches(VOUCHER_PATTERN)
  code!: string;

  @IsInt()
  @Min(1)
  @Max(90)
  percent!: number;

  @IsInt()
  @Min(1)
  @Max(365)
  validDays!: number;

  @IsInt()
  @Min(1)
  @Max(100_000)
  maxUses!: number;
}

const include = {
  variant: { select: { sku: true, productId: true } },
} as const;

function offerResponse({
  variantId,
  variant,
  code,
  percent,
  uses,
  maxUses,
  expiresAt,
}: Prisma.VariantOfferGetPayload<{ include: typeof include }>) {
  return {
    variantId: String(variantId),
    sku: variant.sku,
    productId: String(variant.productId),
    code,
    percent,
    uses,
    maxUses,
    expiresAt: expiresAt.toISOString(),
  };
}

/** Đọc cùng danh sách mã khả dụng cho cửa hàng và trợ lý mua sắm. */
export async function listPublicOffers(db: DatabaseService['client']) {
  const offers = await db.variantOffer.findMany({
    where: {
      expiresAt: { gt: new Date() },
      variant: {
        status: 'ACTIVE',
        stockQuantity: { gt: 0 },
        product: { status: 'ACTIVE', category: { status: 'ACTIVE' } },
      },
    },
    include,
    orderBy: { code: 'asc' },
  });
  return offers
    .filter(({ uses, maxUses }) => uses < maxUses)
    .map(offerResponse);
}

@Controller('offers')
export class OffersController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return listPublicOffers(this.db.client);
  }
}

@Controller('admin/offers')
@UseGuards(AdminWebGuard)
export class AdminOffersController {
  constructor(private readonly db: DatabaseService) {}

  /** Trả tất cả mã cho quản trị, kể cả mã hết hạn. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list() {
    const offers = await this.db.client.variantOffer.findMany({
      include,
      orderBy: { code: 'asc' },
    });
    return offers.map(offerResponse);
  }

  /** Lưu một mã cho biến thể và ghi lịch sử cùng giao dịch. */
  @Put(':id')
  async save(
    @Param('id') id: string,
    @Body() input: OfferInput,
    @Req() request: AdminWebRequest,
  ) {
    requireJson(request);
    const variantId = adminCatalogId(id);
    const data = {
      code: input.code,
      percent: input.percent,
      maxUses: input.maxUses,
      expiresAt: new Date(Date.now() + input.validDays * 86_400_000),
    };
    try {
      const offer = await this.db.client.$transaction(async (tx) => {
        if (
          !(await tx.productVariant.findUnique({
            where: { id: variantId },
            select: { id: true },
          }))
        ) {
          throw new NotFoundException();
        }
        const saved = await tx.variantOffer.upsert({
          where: { variantId },
          update: data,
          create: { variantId, ...data },
          include,
        });
        await tx.adminAuditLog.create({
          data: {
            actorUserId: request.adminUserId,
            action: 'UPDATE',
            targetType: 'VARIANT_OFFER',
            targetId: variantId,
          },
        });
        return saved;
      });
      return offerResponse(offer);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ApiHttpException(
          409,
          'VOUCHER_DUPLICATE',
          'Mã giảm giá đã được dùng cho một biến thể khác.',
        );
      }
      throw error;
    }
  }

  /** Gỡ mã và ghi lịch sử nếu mã còn tồn tại. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() request: AdminWebRequest) {
    const variantId = adminCatalogId(id);
    await this.db.client.$transaction(async (tx) => {
      const { count } = await tx.variantOffer.deleteMany({
        where: { variantId },
      });
      if (count)
        await tx.adminAuditLog.create({
          data: {
            actorUserId: request.adminUserId,
            action: 'DELETE',
            targetType: 'VARIANT_OFFER',
            targetId: variantId,
          },
        });
    });
  }
}
