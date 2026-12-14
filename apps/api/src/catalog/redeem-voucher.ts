import { ApiHttpException } from '../api-http.exception';
import type { Prisma } from '../generated/prisma/client';

/** Giữ một lượt dùng mã trong cùng giao dịch đặt đơn. */
export async function redeemVoucher(
  tx: Prisma.TransactionClient,
  code: string,
  selectedVariantIds: bigint[],
) {
  const offer = await tx.variantOffer.findUnique({ where: { code } });
  if (offer && selectedVariantIds.includes(offer.variantId)) {
    const result = await tx.variantOffer.updateMany({
      where: {
        variantId: offer.variantId,
        code,
        percent: offer.percent,
        maxUses: offer.maxUses,
        expiresAt: { equals: offer.expiresAt, gt: new Date() },
        uses: { lt: offer.maxUses },
      },
      data: { uses: { increment: 1 } },
    });
    if (result.count === 1) return offer;
  }
  throw new ApiHttpException(
    409,
    'VOUCHER_UNAVAILABLE',
    'Mã giảm giá đã hết hạn, hết lượt hoặc không áp dụng cho các món đã chọn.',
  );
}
