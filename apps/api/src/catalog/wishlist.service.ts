import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { Prisma } from '../generated/prisma/client';
import { catalogProduct, IMAGE_ORDER } from './catalog-response';
import { PUBLIC_PRODUCT_VISIBILITY } from './catalog.service';
import type { CatalogPageQuery } from './product-list.query';

@Injectable()
export class WishlistService {
  constructor(private readonly database: DatabaseService) {}

  /** Phân trang các sản phẩm công khai Customer đã lưu. */
  async list(userId: bigint, { page, pageSize }: CatalogPageQuery) {
    const where = { userId, product: PUBLIC_PRODUCT_VISIBILITY };
    return this.database.client.$transaction(
      async (tx) => {
        const total = await tx.wishlistItem.count({ where });
        const offset = (page - 1) * pageSize;
        if (offset >= total) return { items: [], page, pageSize, total };
        const rows = await tx.wishlistItem.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { productId: 'desc' }],
          skip: offset,
          take: pageSize,
          include: {
            product: {
              include: {
                images: { orderBy: IMAGE_ORDER },
                variants: {
                  where: { status: 'ACTIVE' },
                  orderBy: { id: 'asc' },
                },
              },
            },
          },
        });
        return {
          items: rows.map(({ product }) => catalogProduct(product)),
          page,
          pageSize,
          total,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Kiểm tra quan hệ lưu theo khóa Customer và sản phẩm. */
  async isSaved(userId: bigint, productId: bigint) {
    const row = await this.database.client.wishlistItem.findUnique({
      where: { userId_productId: { userId, productId } },
      select: { productId: true },
    });
    return { saved: row !== null };
  }

  /** Lưu một lần cho mỗi Customer và sản phẩm đang công khai. */
  async save(userId: bigint, productId: bigint) {
    const product = await this.database.client.product.findFirst({
      where: { id: productId, ...PUBLIC_PRODUCT_VISIBILITY },
      select: { id: true },
    });
    if (!product) throw new NotFoundException();
    try {
      await this.database.client.wishlistItem.create({
        data: { userId, productId },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
      if (error.code === 'P2003') throw new NotFoundException();
      if (error.code !== 'P2002') throw error;
    }
    return { saved: true };
  }

  /** Bỏ lưu của Customer hiện tại, kể cả khi sản phẩm đã ẩn. */
  async remove(userId: bigint, productId: bigint): Promise<void> {
    await this.database.client.wishlistItem.deleteMany({
      where: { userId, productId },
    });
  }
}
