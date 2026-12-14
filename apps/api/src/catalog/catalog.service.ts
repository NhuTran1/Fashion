import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { Prisma } from '../generated/prisma/client';
import {
  catalogCategory,
  catalogImage,
  catalogProduct,
  IMAGE_ORDER,
} from './catalog-response';
import type { ProductListQuery } from './product-list.query';

const MAX_CATALOG_ID = 18_446_744_073_709_551_615n;
const ACTIVE_VARIANT = { status: 'ACTIVE' };
export const PUBLIC_PRODUCT_VISIBILITY = {
  status: 'ACTIVE',
  category: { status: 'ACTIVE' },
  variants: { some: ACTIVE_VARIANT },
} satisfies Prisma.ProductWhereInput;
const SORT_SQL = {
  POPULAR: Prisma.sql`(
    SELECT COALESCE(SUM(oi.quantity), 0)
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id AND o.status = 'DELIVERED'
    JOIN product_variants pv ON pv.id = oi.variant_id
    WHERE pv.product_id = p.id
  ) DESC, p.created_at DESC, p.id DESC`,
  NEWEST: Prisma.sql`p.created_at DESC, p.id DESC`,
  PRICE_ASC: Prisma.sql`MIN(v.price) ASC, p.id ASC`,
  PRICE_DESC: Prisma.sql`MIN(v.price) DESC, p.id ASC`,
};

const GARMENT_PHRASES = new Set([
  'so mi',
  'ao thun',
  'ao khoac',
  'ao dai',
  'chan vay',
  'quan tay',
  'quan short',
]);

/** Chuẩn hóa từ khóa và tạo điều kiện tìm literal dùng chung cho catalog và gợi ý. */
function catalogSearch(q?: string): Prisma.Sql {
  // Escape ký tự LIKE để từ khóa được dùng nguyên văn, kể cả mã SKU có dấu % hoặc _.
  const tokens = q?.normalize('NFC').trim().split(/\s+/).filter(Boolean) ?? [];
  const searchTerms = new Map<string, boolean>();
  for (let index = 0; index < tokens.length; index++) {
    const pair = tokens.slice(index, index + 2).join(' ');
    const phrase = pair
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/đ/g, 'd');
    if (GARMENT_PHRASES.has(phrase)) {
      searchTerms.set(pair, true);
      index++;
    } else {
      searchTerms.set(tokens[index], false);
    }
  }
  return searchTerms.size === 0
    ? Prisma.empty
    : Prisma.join(
        [...searchTerms].map(([term, garment]) => {
          const literal = term.replace(/[=%_]/g, '=$&');
          const wholeWord =
            garment || (searchTerms.size > 1 && /^\p{L}{1,2}$/u.test(term));
          const pattern = wholeWord
            ? '% ' + literal + ' %'
            : '%' + literal + '%';
          const productText = garment
            ? Prisma.sql`CONCAT_WS(' ', p.name, p.slug)`
            : Prisma.sql`CONCAT_WS(' ', p.name, p.slug, p.description, p.material)`;
          // Các từ ngắn như “sơ”, “mi” cần có ranh giới để không bắt nhầm “sợi”, “mịn”.
          const searchable = wholeWord
            ? Prisma.sql`CONCAT(' ', REGEXP_REPLACE(${productText}, '[^[:alnum:]]+', ' '), ' ')`
            : productText;
          return Prisma.sql`AND (
      ${searchable} COLLATE utf8mb4_0900_ai_ci LIKE ${pattern} ESCAPE '='
      OR EXISTS (
        SELECT 1 FROM product_variants search_variant
        WHERE search_variant.product_id = p.id AND search_variant.status = 'ACTIVE'
        AND search_variant.sku COLLATE utf8mb4_0900_ai_ci LIKE ${'%' + literal + '%'} ESCAPE '='
      )
    )`;
        }),
        ' ',
      );
}

@Injectable()
export class CatalogService {
  constructor(private readonly database: DatabaseService) {}

  /** Trả danh mục ACTIVE cho màn hình catalog công khai. */
  async listActiveCategories() {
    const categories = await this.database.client.category.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { id: 'asc' },
    });
    return categories.map(catalogCategory);
  }

  /** Lấy bộ lọc, ảnh bìa và số sản phẩm công khai của từng danh mục. */
  async facets() {
    const db = this.database.client;
    const [variants, categories, covers] = await Promise.all([
      db.productVariant.groupBy({
        by: ['size', 'color'],
        where: { status: 'ACTIVE', product: PUBLIC_PRODUCT_VISIBILITY },
      }),
      db.product.groupBy({
        by: ['categoryId'],
        where: PUBLIC_PRODUCT_VISIBILITY,
        _count: { _all: true },
      }),
      db.category.findMany({
        where: { status: 'ACTIVE' },
        select: {
          id: true,
          products: {
            where: { ...PUBLIC_PRODUCT_VISIBILITY, images: { some: {} } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: { images: { orderBy: IMAGE_ORDER, take: 1 } },
          },
        },
      }),
    ]);
    return {
      sizes: [...new Set(variants.map(({ size }) => size))],
      colors: [...new Set(variants.map(({ color }) => color))],
      categoryCovers: Object.fromEntries(
        covers.flatMap(({ id, products }) => {
          const image = products[0]?.images[0];
          return image ? [[String(id), catalogImage(image, 'public')]] : [];
        }),
      ),
      categoryCounts: Object.fromEntries(
        categories.map(({ categoryId, _count }) => [
          String(categoryId),
          _count._all,
        ]),
      ),
    };
  }

  /** Trả trước tên và ID, không tải ảnh hay biến thể khi khách đang gõ. */
  async suggestions(q: string) {
    if (q.trim().length < 2) return [];
    const rows = await this.database.client.$queryRaw<
      { id: bigint; name: string }[]
    >`
      SELECT p.id, p.name FROM products p
      JOIN categories c ON c.id = p.category_id AND c.status = 'ACTIVE'
      WHERE p.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.status = 'ACTIVE')
      ${catalogSearch(q)}
      ORDER BY p.created_at DESC, p.id DESC LIMIT 6`;
    return rows.map(({ id, name }) => ({ id: String(id), name }));
  }

  /** Chỉ trả sản phẩm công khai và các biến thể ACTIVE, gồm cả hết hàng. */
  async getProduct(productId: string) {
    if (!/^[1-9][0-9]{0,19}$/.test(productId)) throw new NotFoundException();

    const id = BigInt(productId);
    if (id > MAX_CATALOG_ID) throw new NotFoundException();

    const product = await this.database.client.product.findFirst({
      where: {
        id,
        ...PUBLIC_PRODUCT_VISIBILITY,
      },
      include: {
        variants: { where: ACTIVE_VARIANT, orderBy: { id: 'asc' } },
        images: { orderBy: IMAGE_ORDER },
      },
    });
    if (!product) throw new NotFoundException();

    return catalogProduct(product);
  }

  /** Lọc và xếp hạng sản phẩm theo biến thể hợp lệ trước khi phân trang. */
  async listProducts({
    page,
    pageSize,
    q,
    categoryId,
    audience,
    size,
    color,
    minPrice,
    maxPrice,
    inStock,
    material,
    minRating,
    season,
    sort,
  }: ProductListQuery) {
    const category = categoryId === undefined ? undefined : BigInt(categoryId);
    if (category !== undefined && category > MAX_CATALOG_ID)
      throw new BadRequestException();

    const minimum =
      minPrice === undefined ? undefined : new Prisma.Decimal(minPrice);
    const maximum =
      maxPrice === undefined ? undefined : new Prisma.Decimal(maxPrice);
    if (minimum !== undefined && maximum !== undefined && minimum.gt(maximum)) {
      throw new BadRequestException(
        'Giá tối thiểu không được cao hơn giá tối đa.',
      );
    }

    const matches = Prisma.sql`
      FROM products p
      JOIN categories c ON c.id = p.category_id AND c.status = 'ACTIVE'
      JOIN product_variants v ON v.product_id = p.id AND v.status = 'ACTIVE'
      WHERE p.status = 'ACTIVE'
      ${category === undefined ? Prisma.empty : Prisma.sql`AND p.category_id = ${category}`}
      ${audience === undefined ? Prisma.empty : Prisma.sql`AND p.target_audience = ${audience}`}
        ${
          season === 'winter'
            ? Prisma.sql`AND c.slug IN ('ao-khoac-ao-len')`
            : season === 'summer'
              ? Prisma.sql`AND (c.slug IN ('ao-thun-polo', 'vay-va-dam', 'ao-so-mi-ao-thun', 'ao-so-mi') AND p.slug NOT LIKE '%long-sleeve%')`
              : Prisma.empty
        }
      ${catalogSearch(q)}
      ${size === undefined ? Prisma.empty : Prisma.sql`AND v.size = ${size}`}
      ${color === undefined ? Prisma.empty : Prisma.sql`AND v.color = ${color}`}
      ${minimum === undefined ? Prisma.empty : Prisma.sql`AND v.price >= ${minimum}`}
      ${maximum === undefined ? Prisma.empty : Prisma.sql`AND v.price <= ${maximum}`}
      ${material === undefined ? Prisma.empty : Prisma.sql`AND LOCATE(${material}, p.material) > 0`}
      ${
        minRating === undefined
          ? Prisma.empty
          : Prisma.sql`AND EXISTS (
        SELECT 1 FROM reviews r WHERE r.product_id = p.id AND r.status = 'VISIBLE'
        GROUP BY r.product_id HAVING AVG(r.rating) >= ${minRating}
      )`
      }
      ${inStock === 'true' ? Prisma.sql`AND v.stock_quantity > 0` : Prisma.empty}
    `;
    const offset = (page - 1) * pageSize;

    // Cùng snapshot giúp total, thứ tự và dữ liệu của trang nhất quán.
    return this.database.client.$transaction(
      async (tx) => {
        const [{ total: matchingProducts }] = await tx.$queryRaw<
          { total: bigint }[]
        >`
        SELECT COUNT(DISTINCT p.id) AS total ${matches}
      `;
        const total = Number(matchingProducts);
        if (offset >= total) return { items: [], page, pageSize, total };

        const ranked = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT p.id ${matches}
        GROUP BY p.id, p.created_at
        ORDER BY ${SORT_SQL[sort]}
        LIMIT ${pageSize} OFFSET ${offset}
      `;
        const products = await tx.product.findMany({
          where: { id: { in: ranked.map(({ id }) => id) } },
          include: {
            images: { orderBy: IMAGE_ORDER },
            variants: {
              where: {
                status: 'ACTIVE',
                size,
                color,
                price: { gte: minimum, lte: maximum },
                stockQuantity: inStock === 'true' ? { gt: 0 } : undefined,
              },
              orderBy: { id: 'asc' },
            },
          },
        });

        const productsById = new Map(
          products.map((product) => [product.id, product]),
        );
        const items = ranked.map(({ id }) =>
          catalogProduct(productsById.get(id)!),
        );
        return { items, page, pageSize, total };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
