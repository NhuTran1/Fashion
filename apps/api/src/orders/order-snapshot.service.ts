import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { readDeliveryPoint } from '../auth/me.service';
import { ApiHttpException } from '../api-http.exception';
import { Prisma } from '../generated/prisma/client';

const MAX_ORDER_AMOUNT = new Prisma.Decimal('9999999999.99');
const DEMO_SHIPPING_FEE = new Prisma.Decimal(0);

export const ORDER_SNAPSHOT_INCLUDE = {
  items: { orderBy: { variantId: 'asc' } },
} satisfies Prisma.OrderInclude;

export interface OrderSnapshotInput {
  userId: bigint;
  addressId: bigint;
  items: ReadonlyArray<{ variantId: bigint; quantity: number }>;
  voucherCode?: string;
  idempotencyKey: string;
  requestFingerprint: string;
}

interface ValidatedOrderIntent {
  address: {
    name: string;
    phone: string;
    addressText: string;
    deliveryPoint?: { latitude: number; longitude: number };
  };
  items: ReadonlyArray<{ variantId: bigint; quantity: number }>;
}

@Injectable()
export class OrderSnapshotService {
  /** Lưu snapshot từ dữ liệu của Customer trong transaction do checkout truyền vào. */
  async create(tx: Prisma.TransactionClient, input: OrderSnapshotInput) {
    const intent = await this.validateIntent(tx, input);
    return this.persist(tx, input, intent);
  }

  /** Xác minh chủ địa chỉ và đối chiếu giỏ trước khi checkout thay đổi tồn. */
  async validateIntent(
    tx: Prisma.TransactionClient,
    input: OrderSnapshotInput,
    allowSelection = false,
  ): Promise<ValidatedOrderIntent> {
    const address = await tx.address.findUnique({
      where: { id: input.addressId, userId: input.userId },
      select: {
        name: true,
        phone: true,
        addressText: true,
        deliveryPoint: true,
      },
    });
    if (!address) throw new NotFoundException();

    const cartItems = await tx.cartItem.findMany({
      where: { cart: { userId: input.userId } },
      orderBy: { variantId: 'asc' },
      select: { variantId: true, quantity: true },
    });
    const quantities = new Map(
      cartItems.map(({ variantId, quantity }) => [variantId, quantity]),
    );
    const selectedIds = new Set(input.items.map(({ variantId }) => variantId));
    if (
      !input.items.length ||
      (!allowSelection && cartItems.length !== input.items.length) ||
      selectedIds.size !== input.items.length ||
      input.items.some(
        ({ variantId, quantity }) => quantities.get(variantId) !== quantity,
      )
    ) {
      throw new ApiHttpException(
        409,
        'CART_CHANGED',
        'Giỏ hàng đã thay đổi. Vui lòng kiểm tra lại.',
      );
    }

    const { deliveryPoint, ...details } = address;
    const point = readDeliveryPoint(deliveryPoint);
    return {
      address: { ...details, ...(point ? { deliveryPoint: point } : {}) },
      items: input.items,
    };
  }

  /** Lấy giá catalog và ghi snapshot từ các dòng giỏ đã được xác minh. */
  async persist(
    tx: Prisma.TransactionClient,
    input: Pick<
      OrderSnapshotInput,
      'userId' | 'idempotencyKey' | 'requestFingerprint'
    >,
    intent: ValidatedOrderIntent,
    offer?: { variantId: bigint; percent: number },
  ) {
    const variants = await tx.productVariant.findMany({
      where: { id: { in: intent.items.map(({ variantId }) => variantId) } },
      select: {
        id: true,
        sku: true,
        size: true,
        color: true,
        price: true,
        product: { select: { name: true } },
      },
    });
    const variantsById = new Map(
      variants.map((variant) => [variant.id, variant]),
    );

    let subtotal = new Prisma.Decimal(0);
    const items = intent.items.map(({ variantId, quantity }) => {
      const variant = variantsById.get(variantId);
      if (!variant) throw new InternalServerErrorException();
      const unitPrice =
        offer?.variantId === variantId
          ? variant.price
              .times(100 - offer.percent)
              .div(100)
              .toDecimalPlaces(2)
          : variant.price;
      const lineTotal = unitPrice.times(quantity);
      subtotal = subtotal.plus(lineTotal);
      return {
        variantId,
        quantity,
        skuSnapshot: variant.sku,
        nameSnapshot: variant.product.name,
        sizeSnapshot: variant.size,
        colorSnapshot: variant.color,
        unitPrice,
        lineTotal,
      };
    });
    const total = subtotal.plus(DEMO_SHIPPING_FEE);
    if (total.gt(MAX_ORDER_AMOUNT)) throw new InternalServerErrorException();

    return tx.order.create({
      data: {
        userId: input.userId,
        status: 'PENDING',
        addressSnapshot: intent.address,
        subtotal,
        shippingFee: DEMO_SHIPPING_FEE,
        total,
        idempotencyKey: input.idempotencyKey,
        requestFingerprint: input.requestFingerprint,
        items: { create: items },
      },
      include: ORDER_SNAPSHOT_INCLUDE,
    });
  }
}
