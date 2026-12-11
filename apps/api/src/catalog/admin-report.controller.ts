import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { Prisma } from '../generated/prisma/client';
import { AdminWebGuard } from './admin-web.guard';

@Controller('admin/reports')
@UseGuards(AdminWebGuard)
export class AdminReportController {
  constructor(private readonly database: DatabaseService) {}

  /** Tổng hợp đơn demo theo ngày đặt trong 30 ngày, chỉ cộng đơn đã giao và ghi nhận COD. */
  @Get('sales')
  @Header('Cache-Control', 'no-store')
  async sales() {
    const zone = 7 * 60 * 60 * 1000;
    const today = new Date(Date.now() + zone).toISOString().slice(0, 10);
    const through = Date.parse(today + 'T00:00:00Z') - zone;
    const end = new Date(through + 86_400_000);
    const start = new Date(end.getTime() - 30 * 86_400_000);
    const rows = await this.database.client.$queryRaw<
      Array<{
        date: string;
        orders: bigint;
        delivered: bigint;
        sales: Prisma.Decimal;
      }>
    >`
      SELECT DATE_FORMAT(DATE_ADD(o.created_at, INTERVAL 7 HOUR), '%Y-%m-%d') AS date,
        COUNT(*) AS orders,
        SUM(CASE WHEN o.status = 'DELIVERED' AND p.status = 'PAID' THEN 1 ELSE 0 END) AS delivered,
        SUM(CASE WHEN o.status = 'DELIVERED' AND p.status = 'PAID' THEN o.total ELSE 0 END) AS sales
      FROM orders o LEFT JOIN payment_records p ON p.order_id = o.id
      WHERE o.created_at >= ${start} AND o.created_at < ${end}
      GROUP BY date ORDER BY date DESC`;
    const orders = rows.reduce((sum, row) => sum + Number(row.orders), 0);
    const delivered = rows.reduce((sum, row) => sum + Number(row.delivered), 0);
    const sales = rows.reduce(
      (sum, row) => sum.plus(row.sales),
      new Prisma.Decimal(0),
    );
    return {
      days: 30,
      orders,
      delivered,
      sales: sales.toFixed(2),
      rows: rows.map((row) => ({
        date: row.date,
        orders: Number(row.orders),
        delivered: Number(row.delivered),
        sales: new Prisma.Decimal(row.sales).toFixed(2),
      })),
    };
  }
}
