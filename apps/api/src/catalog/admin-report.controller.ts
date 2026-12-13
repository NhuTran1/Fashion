import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { DatabaseService } from '../database/database.service';
import { Prisma } from '../generated/prisma/client';
import { AdminWebGuard } from './admin-web.guard';
import { catalogImage, IMAGE_ORDER } from './catalog-response';
import { PUBLIC_PRODUCT_VISIBILITY } from './catalog.service';

const DAY = 86_400_000;
const VIETNAM_OFFSET = 7 * 60 * 60 * 1000;

class SalesReportQuery {
  @IsOptional()
  @IsIn(['7', '30', '90'])
  days = '30';
}

@Controller('admin/reports')
@UseGuards(AdminWebGuard)
export class AdminReportController {
  constructor(private readonly database: DatabaseService) {}

  /** Tổng hợp theo ngày đặt tại Việt Nam, cùng snapshot cho doanh số, khách mua lại và tồn. */
  @Get('sales')
  @Header('Cache-Control', 'no-store')
  async sales(@Query() query: SalesReportQuery) {
    const days = Number(query.days);
    const localDay = Math.floor((Date.now() + VIETNAM_OFFSET) / DAY) * DAY;
    const end = new Date(localDay + DAY - VIETNAM_OFFSET);
    const start = new Date(end.getTime() - days * DAY);
    const db = this.database.client;
    const inPeriod = Prisma.sql`o.created_at >= ${start} AND o.created_at < ${end}`;
    const delivered = Prisma.sql`o.status = 'DELIVERED' AND p.status = 'PAID' AND p.method = 'COD'`;
    const [
      daily,
      dailyActivity,
      statuses,
      buyers,
      accounts,
      top,
      stock,
      alerts,
      featured,
      returnCount,
    ] = await db.$transaction(
      [
        db.$queryRaw<
          Array<{
            date: string;
            orders: bigint;
            delivered: bigint;
            cancelled: bigint;
            sales: Prisma.Decimal;
          }>
        >`
        SELECT DATE_FORMAT(DATE_ADD(o.created_at, INTERVAL 7 HOUR), '%Y-%m-%d') AS date,
          COUNT(*) AS orders,
          SUM(o.status = 'CANCELLED') AS cancelled,
          SUM(CASE WHEN ${delivered} THEN 1 ELSE 0 END) AS delivered,
          SUM(CASE WHEN ${delivered} THEN o.total ELSE 0 END) AS sales
        FROM orders o LEFT JOIN payment_records p ON p.order_id = o.id
        WHERE ${inPeriod}
        GROUP BY date`,
        db.$queryRaw<
          Array<{ date: string; signIns: bigint; newCustomers: bigint }>
        >`
            SELECT activity.date, SUM(activity.signIns) AS signIns, SUM(activity.newCustomers) AS newCustomers
            FROM (
              SELECT DATE_FORMAT(DATE_ADD(visitor.created_at, INTERVAL 7 HOUR), '%Y-%m-%d') AS date,
                COUNT(DISTINCT visitor.user_id) AS signIns, 0 AS newCustomers
              FROM sessions visitor JOIN users u ON u.id = visitor.user_id AND u.role = 'CUSTOMER'
              WHERE visitor.created_at >= ${start} AND visitor.created_at < ${end}
              GROUP BY date
              UNION ALL
              SELECT DATE_FORMAT(DATE_ADD(u.created_at, INTERVAL 7 HOUR), '%Y-%m-%d') AS date,
                0 AS signIns, COUNT(*) AS newCustomers
              FROM users u
              WHERE u.role = 'CUSTOMER' AND u.created_at >= ${start} AND u.created_at < ${end}
              GROUP BY date
            ) activity GROUP BY activity.date`,
        db.$queryRaw<Array<{ status: string; count: bigint }>>`
        SELECT o.status, COUNT(*) AS count FROM orders o WHERE ${inPeriod} GROUP BY o.status`,
        db.$queryRaw<
          Array<{ customers: bigint; repeatCustomers: bigint | null }>
        >`
        SELECT COUNT(*) AS customers, SUM(CASE WHEN buyer.purchases > 1 OR EXISTS (
          SELECT 1 FROM orders past
          WHERE past.user_id = buyer.user_id AND past.created_at < ${start} AND past.status = 'DELIVERED'
        ) THEN 1 ELSE 0 END) AS repeatCustomers
        FROM (
          SELECT o.user_id, COUNT(*) AS purchases FROM orders o
          WHERE ${inPeriod} AND o.status = 'DELIVERED' GROUP BY o.user_id
        ) buyer`,
        db.$queryRaw<Array<{ signIns: bigint; repeatSignIns: bigint | null }>>`
          SELECT COUNT(*) AS signIns, SUM(CASE WHEN account.loginDays > 1 OR EXISTS (
            SELECT 1 FROM sessions past WHERE past.user_id = account.user_id AND past.created_at < ${start}
          ) THEN 1 ELSE 0 END) AS repeatSignIns
          FROM (
            SELECT visitor.user_id, COUNT(DISTINCT DATE(DATE_ADD(visitor.created_at, INTERVAL 7 HOUR))) AS loginDays
            FROM sessions visitor JOIN users u ON u.id = visitor.user_id AND u.role = 'CUSTOMER'
            WHERE visitor.created_at >= ${start} AND visitor.created_at < ${end}
            GROUP BY visitor.user_id
          ) account`,
        db.$queryRaw<
          Array<{
            id: bigint;
            name: string;
            units: bigint;
            sales: Prisma.Decimal;
            imageId: bigint | null;
          }>
        >`
        SELECT product.id, product.name, SUM(item.quantity) AS units, SUM(item.line_total) AS sales,
          (SELECT picture.id FROM product_images picture WHERE picture.product_id = product.id
            ORDER BY picture.sort_order ASC, picture.id ASC LIMIT 1) AS imageId
        FROM orders o JOIN payment_records p ON p.order_id = o.id
          JOIN order_items item ON item.order_id = o.id
          JOIN product_variants v ON v.id = item.variant_id JOIN products product ON product.id = v.product_id
        WHERE ${inPeriod} AND ${delivered}
        GROUP BY product.id, product.name ORDER BY units DESC, sales DESC, product.id ASC LIMIT 8`,
        db.$queryRaw<
          Array<{
            units: bigint | null;
            skus: bigint;
            low: bigint | null;
            outCount: bigint | null;
          }>
        >`
        SELECT SUM(v.stock_quantity) AS units, COUNT(*) AS skus,
          SUM(CASE WHEN v.stock_quantity BETWEEN 1 AND 5 THEN 1 ELSE 0 END) AS low,
          SUM(CASE WHEN v.stock_quantity = 0 THEN 1 ELSE 0 END) AS outCount
        FROM product_variants v JOIN products p ON p.id = v.product_id
          JOIN categories c ON c.id = p.category_id
        WHERE v.status = 'ACTIVE' AND p.status = 'ACTIVE' AND c.status = 'ACTIVE'`,
        db.productVariant.findMany({
          where: {
            status: 'ACTIVE',
            stockQuantity: { lte: 5 },
            product: { status: 'ACTIVE', category: { status: 'ACTIVE' } },
          },
          select: {
            id: true,
            productId: true,
            sku: true,
            stockQuantity: true,
            product: {
              select: { name: true, images: { orderBy: IMAGE_ORDER, take: 1 } },
            },
          },
          orderBy: [{ stockQuantity: 'asc' }, { id: 'asc' }],
          take: 8,
        }),
        db.product.findMany({
          where: { ...PUBLIC_PRODUCT_VISIBILITY, images: { some: {} } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 6,
          select: {
            id: true,
            name: true,
            category: { select: { name: true } },
            images: { orderBy: IMAGE_ORDER, take: 1 },
            variants: {
              where: { status: 'ACTIVE' },
              select: { stockQuantity: true },
            },
          },
        }),
        db.returnRequest.count({ where: { status: 'REQUESTED' } }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const byDate = new Map(daily.map((row) => [row.date, row]));
    const activityByDate = new Map(dailyActivity.map((row) => [row.date, row]));
    const rows = Array.from({ length: days }, (_, index) => {
      const date = new Date(localDay - index * DAY).toISOString().slice(0, 10);
      const row = byDate.get(date);
      const activity = activityByDate.get(date);
      return {
        date,
        orders: Number(row?.orders ?? 0),
        delivered: Number(row?.delivered ?? 0),
        cancelled: Number(row?.cancelled ?? 0),
        signIns: Number(activity?.signIns ?? 0),
        newCustomers: Number(activity?.newCustomers ?? 0),
        sales: new Prisma.Decimal(row?.sales ?? 0).toFixed(2),
      };
    });
    const [{ customers, repeatCustomers }] = buyers;
    const [{ signIns, repeatSignIns }] = accounts;
    const [{ units, skus, low, outCount }] = stock;
    return {
      days,
      orders: rows.reduce((total, row) => total + row.orders, 0),
      delivered: rows.reduce((total, row) => total + row.delivered, 0),
      sales: rows
        .reduce((total, row) => total.plus(row.sales), new Prisma.Decimal(0))
        .toFixed(2),
      rows,
      statuses: statuses.map(({ status, count }) => ({
        status,
        count: Number(count),
      })),
      customers: Number(customers),
      repeatCustomers: Number(repeatCustomers ?? 0),
      signIns: Number(signIns),
      repeatSignIns: Number(repeatSignIns ?? 0),
      top: top.map(({ id, name, units, sales, imageId }) => ({
        id: String(id),
        name,
        units: Number(units),
        sales: new Prisma.Decimal(sales).toFixed(2),
        imageUrl: imageId
          ? '/api/v1/admin/products/' + id + '/images/' + imageId + '/file'
          : null,
      })),
      stock: {
        units: Number(units ?? 0),
        skus: Number(skus),
        low: Number(low ?? 0),
        out: Number(outCount ?? 0),
        alerts: alerts.map(
          ({ id, sku, stockQuantity, productId, product }) => ({
            id: String(id),
            sku,
            stockQuantity,
            productId: String(productId),
            productName: product.name,
            imageUrl: product.images[0]
              ? catalogImage(product.images[0], 'admin').url
              : null,
          }),
        ),
      },
      featured: featured.map(({ id, name, category, images, variants }) => ({
        id: String(id),
        name,
        category: category.name,
        imageUrl: catalogImage(images[0], 'admin').url,
        stock: variants.reduce(
          (total, variant) => total + variant.stockQuantity,
          0,
        ),
      })),
      pendingReturns: returnCount,
    };
  }
}
