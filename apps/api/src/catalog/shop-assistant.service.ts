import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { Prisma } from '../generated/prisma/client';
import { catalogProduct, IMAGE_ORDER } from './catalog-response';
import { PUBLIC_PRODUCT_VISIBILITY } from './catalog.service';
import { GroqService, SHOP_ADVICE } from './groq.service';
import type { SizeAdviceDto } from './shop-assistant.dto';

const IN_STOCK = { status: 'ACTIVE', stockQuantity: { gt: 0 } };
const SHOP_PRODUCT_RELATIONS = {
  variants: { where: IN_STOCK, orderBy: [{ price: 'asc' }, { id: 'asc' }] },
  images: { take: 1, orderBy: IMAGE_ORDER },
} satisfies Prisma.ProductInclude;

function normalized(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

const INTENTS = [
  ['ao', 'Tìm áo'],
  ['quan', 'Tìm quần'],
  ['quan short', 'Quần short'],
  ['quan ong rong', 'Quần ống rộng'],
  ['ao dai', 'Áo dài'],
  ['vay', 'Tìm váy'],
  ['dam', 'Tìm đầm'],
  ['so mi', 'Áo sơ mi'],
  ['ao thun', 'Áo thun'],
  ['khoac', 'Áo khoác'],
  ['len', 'Len'],
  ['linen', 'Linen'],
  ['cotton', 'Cotton'],
  ['jean', 'Jean'],
  ['den', 'Đen'],
  ['trang', 'Trắng'],
  ['nau', 'Nâu'],
  ['xanh', 'Xanh'],
  ['cong so', 'Công sở'],
  ['di lam', 'Công sở'],
  ['di choi', 'Đi chơi'],
  ['mua he', 'Mùa hè'],
  ['mua dong', 'Mùa đông'],
  ['phoi', 'Phối đồ'],
] as const;
const GARMENTS = new Set([
  'ao',
  'quan',
  'quan short',
  'quan ong rong',
  'ao dai',
  'vay',
  'dam',
  'so mi',
  'ao thun',
  'khoac',
  'jean',
]);
const TONES = new Set(['den', 'trang', 'nau', 'xanh']);
const FABRICS = new Set(['len', 'linen', 'cotton']);

/** So khớp từ nguyên vẹn, kể cả khi tên có dấu câu hoặc nhiều dấu cách. */
function hasTerm(input: string, term: string): boolean {
  return ` ${normalized(input)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `.includes(` ${term} `);
}

function recognizedWords(input: string) {
  return INTENTS.filter(([term]) => hasTerm(input, term));
}

/** Đọc ngân sách VND từ cách nói phổ biến trong phần tư vấn. */
function budgetLimit(message: string): number | undefined {
  const found =
    /(?:duoi|toi da|ngan sach|khong qua|tam|khoang)\s*[:=]?\s*([\d.,]+)\s*(nghin|ngan|trieu|k|tr|vnd|dong|d)?/.exec(
      normalized(message),
    );
  if (!found) return;
  const amount = /^(?:\d{1,3})(?:[.,]\d{3})+$/.test(found[1])
    ? Number(found[1].replace(/[.,]/g, ''))
    : Number(found[1].replace(',', '.'));
  const multiplier = ['tr', 'trieu'].includes(found[2])
    ? 1_000_000
    : ['k', 'nghin', 'ngan'].includes(found[2])
      ? 1000
      : 1;
  const total = amount * multiplier;
  return Number.isFinite(total) && total > 0 ? total : undefined;
}

@Injectable()
export class ShopAssistantService {
  constructor(
    private readonly database: DatabaseService,
    private readonly groq: GroqService,
  ) {}

  /** Xếp hạng từ lượt bán đã giao và danh mục khách từng mua hoặc yêu thích. */
  async recommendations(userId?: bigint, onlySold = false) {
    const db = this.database.client;
    const preference =
      userId === undefined
        ? Prisma.empty
        : Prisma.sql`
      LEFT JOIN (
        SELECT p.category_id, SUM(h.weight) AS preference
        FROM (
          SELECT w.product_id, 3 AS weight FROM wishlist_items w WHERE w.user_id = ${userId}
          UNION ALL
          SELECT ordered_v.product_id, 2 AS weight
          FROM orders uo JOIN order_items oi ON oi.order_id = uo.id
            JOIN product_variants ordered_v ON ordered_v.id = oi.variant_id
          WHERE uo.user_id = ${userId} AND uo.status = 'DELIVERED'
        ) h JOIN products p ON p.id = h.product_id
        GROUP BY p.category_id
      ) pref ON pref.category_id = p.category_id`;
    const rows = await db.$queryRaw<{ id: bigint; sold: bigint | null }[]>`
      SELECT p.id, sales.sold FROM products p
      JOIN categories c ON c.id = p.category_id AND c.status = 'ACTIVE'
      LEFT JOIN (
        SELECT v.product_id, SUM(oi.quantity) AS sold
        FROM order_items oi JOIN orders o ON o.id = oi.order_id AND o.status = 'DELIVERED'
        JOIN product_variants v ON v.id = oi.variant_id GROUP BY v.product_id
      ) sales ON sales.product_id = p.id
      ${preference}
      WHERE p.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM product_variants ready WHERE ready.product_id = p.id
          AND ready.status = 'ACTIVE' AND ready.stock_quantity > 0)
        ${onlySold ? Prisma.sql`AND sales.sold > 0` : Prisma.empty}
      ORDER BY ${userId === undefined ? Prisma.empty : Prisma.sql`COALESCE(pref.preference, 0) DESC,`}
        COALESCE(sales.sold, 0) DESC, p.created_at DESC, p.id DESC
      LIMIT 8`;
    const products = await db.product.findMany({
      where: {
        ...PUBLIC_PRODUCT_VISIBILITY,
        id: { in: rows.map(({ id }) => id) },
        variants: { some: IN_STOCK },
      },
      include: SHOP_PRODUCT_RELATIONS,
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    return rows.flatMap(({ id }) => {
      const product = byId.get(id);
      return product ? [catalogProduct(product)] : [];
    });
  }

  /** Gợi ý tên và SKU công khai cho ô tìm kiếm. */
  async search(query: string) {
    const q = query.trim();
    if (q.length < 2) return [];
    const rows = await this.database.client.product.findMany({
      where: {
        ...PUBLIC_PRODUCT_VISIBILITY,
        OR: [
          { name: { contains: q } },
          { variants: { some: { status: 'ACTIVE', sku: { contains: q } } } },
        ],
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 6,
    });
    return rows.map(({ id, name }) => ({ id: id.toString(), name }));
  }

  /** Tư vấn mua đồ từ dữ liệu catalog. Chỉ gửi từ khóa mua sắm đã nhận diện tới Groq. */
  async chat(raw: string) {
    const question = normalized(raw);
    if (/doi tra|hoan tien|tra hang|doi size|doi hang/.test(question))
      return {
        reply:
          'Mở Đơn hàng, chọn đơn đã giao rồi vào Đổi trả sau khi giao. Chọn món cần đổi hoặc trả, ghi lý do và size muốn đổi nếu có. Cửa hàng sẽ xem xét yêu cầu.',
        products: [],
        source: 'catalog',
      };
    if (/tra cuu|don hang|ma don/.test(question))
      return {
        reply:
          'Hãy mở Đơn hàng sau khi đăng nhập để xem các đơn thuộc tài khoản của bạn.',
        products: [],
        source: 'catalog',
      };
    if (/thanh toan|van chuyen|giao hang|phi ship/.test(question))
      return {
        reply:
          'Bản demo hỗ trợ đặt hàng COD. Sau khi chọn địa chỉ, bạn có thể kiểm tra tổng dự kiến trên trang thanh toán.',
        products: [],
        source: 'catalog',
      };

    const words = recognizedWords(raw);
    const garmentTerms = words
      .map(([term]) => term)
      .filter((term) => GARMENTS.has(term));
    const wardrobe = garmentTerms.filter(
      (term) =>
        !garmentTerms.some(
          (other) =>
            other !== term &&
            (other.startsWith(`${term} `) ||
              (term === 'ao' && ['so mi', 'khoac'].includes(other)) ||
              (term === 'quan' && other === 'jean')),
        ),
    );
    const colors = words
      .map(([term]) => term)
      .filter((term) => TONES.has(term));
    const fabrics = words
      .map(([term]) => term)
      .filter((term) => FABRICS.has(term));
    const maximum = budgetLimit(raw);
    if (!words.length) {
      return {
        reply:
          'Bạn muốn tìm áo, quần hay váy? Có thể kèm màu, chất liệu và ngân sách, ví dụ “áo sơ mi trắng dưới 400 nghìn”.',
        products: [],
        source: 'catalog',
      };
    }
    const variants = {
      ...IN_STOCK,
      ...(maximum === undefined ? {} : { price: { lte: maximum } }),
    };
    const textConditions = words
      .filter(([term]) => wardrobe.includes(term) || FABRICS.has(term))
      .flatMap(([term, label]) => {
        const token = label
          .toLowerCase()
          .replace(/^tìm /, '')
          .replace(/^áo (?=sơ mi|khoác)/, '');
        return GARMENTS.has(term)
          ? [{ name: { contains: token } }]
          : [
              { name: { contains: token } },
              { material: { contains: token } },
              { description: { contains: token } },
            ];
      });
    const rows = await this.database.client.product.findMany({
      where: {
        ...PUBLIC_PRODUCT_VISIBILITY,
        variants: { some: variants },
        ...(textConditions.length ? { OR: textConditions } : {}),
      },
      include: {
        ...SHOP_PRODUCT_RELATIONS,
        variants: { ...SHOP_PRODUCT_RELATIONS.variants, where: variants },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 40,
    });
    const matches = rows
      .map((product) => ({
        ...product,
        variants: product.variants.filter(
          (variant) =>
            !colors.length ||
            colors.some((term) => hasTerm(variant.color, term)),
        ),
      }))
      .filter((product) => {
        const description = `${product.name} ${product.material ?? ''} ${product.description}`;
        return (
          product.variants.length &&
          (!wardrobe.length ||
            wardrobe.some((term) => hasTerm(product.name, term))) &&
          fabrics.every((term) => hasTerm(description, term))
        );
      })
      .slice(0, 12);
    if (!matches.length) {
      return {
        reply:
          'Chưa tìm thấy sản phẩm còn hàng khớp yêu cầu. Bạn có thể đổi màu, chất liệu hoặc tăng ngân sách.',
        products: [],
        source: 'catalog',
      };
    }
    const selection = await this.groq.select(
      words.map(([, label]) => label).join(', '),
      matches.map((product) => ({
        id: product.id.toString(),
        name: product.name,
        material: product.material ?? undefined,
        price: product.variants[0].price.toFixed(2),
        colors: [...new Set(product.variants.map(({ color }) => color))].slice(
          0,
          8,
        ),
        sizes: [...new Set(product.variants.map(({ size }) => size))].slice(
          0,
          8,
        ),
        description: product.description.slice(0, 180),
      })),
    );
    const byId = new Map(
      matches.map((product) => [product.id.toString(), product]),
    );
    const selected = selection
      ? selection.productIds.flatMap((id) => byId.get(id) ?? [])
      : matches.slice(0, 4);
    return {
      reply: selection?.advice
        ? SHOP_ADVICE[selection.advice]
        : 'Đây là các mẫu đang có trong cửa hàng theo yêu cầu của bạn.',
      products: selected.map((product) => catalogProduct(product)),
      source: selection ? 'groq' : 'catalog',
    };
  }

  /** Đối chiếu số đo với khoảng cm do Admin nhập trong bảng của sản phẩm. */
  sizeAdvice(
    sizeGuide: string | undefined,
    inStockSizes: string[],
    input: SizeAdviceDto,
  ) {
    const submitted = [
      { term: 'eo', label: 'eo', value: input.waist },
      { term: 'nguc', label: 'ngực', value: input.chest },
      { term: 'mong', label: 'mông', value: input.hip },
    ].filter((measure) => measure.value !== undefined);
    if (!submitted.length)
      throw new BadRequestException('Nhập ít nhất một số đo.');
    const rows = (sizeGuide ?? '').split('\n');
    const matches = rows.flatMap((row) => {
      const separator = row.search(/[|·:]/);
      if (separator < 1) return [];
      const size = row.slice(0, separator).trim();
      const ranges = normalized(row.slice(separator + 1));
      if (!inStockSizes.includes(size)) return [];
      const fits = submitted.every(({ term, value }) => {
        const match = new RegExp(
          `\\b${term}\\s*(\\d{2,3})\\s*[-–~]\\s*(\\d{2,3})`,
        ).exec(ranges);
        return (
          match !== null &&
          value! >= Number(match[1]) &&
          value! <= Number(match[2])
        );
      });
      return fits ? [size] : [];
    });
    return {
      sizes: [...new Set(matches)],
      checked: submitted.map(({ label }) => label),
    };
  }
}
