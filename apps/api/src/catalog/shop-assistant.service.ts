import { listPublicOffers } from './offers.controller';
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
  ['polo', 'Polo'],
  ['blazer', 'Blazer'],
  ['ao thun', 'Áo thun'],
  ['hoodie', 'Hoodie'],
  ['denim', 'Denim'],
  ['khoac', 'Áo khoác'],
  ['len', 'Len'],
  ['linen', 'Linen'],
  ['cotton', 'Cotton'],
  ['jeans', 'Jeans'],
  ['jean', 'Jean'],
  ['den', 'Đen'],
  ['trang', 'Trắng'],
  ['nau', 'Nâu'],
  ['xanh', 'Xanh'],
  ['do', 'Đỏ'],
  ['be', 'Be'],
  ['xam', 'Xám'],
  ['hong', 'Hồng'],
  ['tim', 'Tím'],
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
  'polo',
  'blazer',
  'ao thun',
  'hoodie',
  'khoac',
  'jean',
  'jeans',
]);
const TONES = new Set([
  'den',
  'trang',
  'nau',
  'xanh',
  'do',
  'be',
  'xam',
  'hong',
  'tim',
]);
const FABRICS = new Set(['len', 'linen', 'cotton', 'denim']);

/** So khớp từ nguyên vẹn, kể cả khi tên có dấu câu hoặc nhiều dấu cách. */
function hasTerm(input: string, term: string): boolean {
  return ` ${normalized(input)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `.includes(` ${term} `);
}

function recognizedWords(input: string) {
  const original = input.toLocaleLowerCase('vi').normalize('NFC');
  return INTENTS.filter(([term, label]) => {
    if (term === 'do' || term === 'tim' || term === 'den') {
      const words = original.split(/[^\p{L}\p{N}]+/u);
      return (
        words.includes(label.toLocaleLowerCase('vi')) ||
        (term === 'den' && words.includes('den')) ||
        hasTerm(input, 'mau ' + term)
      );
    }
    return hasTerm(input, term);
  });
}

/** Chỉ gợi ý đồ giữ ấm khi dữ liệu cửa hàng mô tả chất liệu hoặc kết cấu phù hợp. */
function winterReason(product: {
  name: string;
  material: string | null;
  description: string;
}) {
  const { name, material, description } = product;
  if (hasTerm(name, 'ao khoac phao') || hasTerm(description, 'chan bong'))
    return 'có lớp chần giữ ấm';
  if (
    ['lot long', 'lot ni', 'giu am'].some((term) => hasTerm(description, term))
  )
    return 'được mô tả là đồ giữ ấm';
  if (
    ['len', 'ni'].some(
      (term) => hasTerm(material ?? '', term) || hasTerm(name, term),
    )
  )
    return 'có chất vải phù hợp để mặc khi trời lạnh';
  return undefined;
}

/** Phân biệt từ chỉ người mặc với các từ đồng âm sau khi bỏ dấu. */
function requestedAudience(
  message: string,
): 'MEN' | 'WOMEN' | 'UNISEX' | undefined {
  const text = message.toLocaleLowerCase('vi').normalize('NFC');
  const has = (phrase: string) =>
    ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `.includes(` ${phrase} `);
  if (
    [
      'unisex',
      'phi giới tính',
      'phi gioi tinh',
      'cả nam và nữ',
      'ca nam va nu',
    ].some(has)
  )
    return 'UNISEX';
  const men = ['nam', 'đàn ông', 'dan ong', 'nam giới', 'menswear', 'men'].some(
    has,
  );
  const women = [
    'nữ',
    'cho nu',
    'đồ nu',
    'do nu',
    'quần áo nu',
    'phụ nữ',
    'phu nu',
    'women',
    'womenswear',
  ].some(has);
  return men === women ? undefined : men ? 'MEN' : 'WOMEN';
}

const AUDIENCE_LABEL = {
  MEN: 'nam',
  WOMEN: 'nữ',
  UNISEX: 'cho cả nam và nữ',
} as const;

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
        SELECT p.category_id, SUM(h.weight) AS preference,
          SUM(CASE WHEN p.target_audience = 'MEN' THEN h.weight ELSE 0 END) AS men,
          SUM(CASE WHEN p.target_audience = 'WOMEN' THEN h.weight ELSE 0 END) AS women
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
        ${userId === undefined ? Prisma.empty : Prisma.sql`AND pref.preference > 0`}
      ORDER BY ${
        userId === undefined
          ? Prisma.empty
          : Prisma.sql`pref.preference DESC,
        CASE p.target_audience WHEN 'MEN' THEN pref.men WHEN 'WOMEN' THEN pref.women ELSE 0 END DESC,`
      }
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

  /** Tư vấn mua đồ từ dữ liệu catalog. Chỉ gửi từ khóa mua sắm đã nhận diện tới Groq. */
  async chat(raw: string, previous?: string, allowGroq = true) {
    const question = normalized(raw);
    if (hasTerm(raw, 'groq') || hasTerm(raw, 'api groq')) {
      const configured = allowGroq && Boolean(process.env.GROQ_API_KEY?.trim());
      return {
        reply: !allowGroq
          ? 'Bạn đang tra catalog ở chế độ khách. Đăng nhập để dùng trợ lý mua sắm có xếp hạng AI khi khả dụng.'
          : configured
            ? 'Cửa hàng đã cấu hình Groq để xếp hạng một số kết quả mua sắm. Câu trả lời dùng Groq sẽ có nhãn Groq · Dữ liệu cửa hàng.'
            : 'Cửa hàng hiện đang tra cứu catalog. Groq sẽ khả dụng sau khi quản trị viên cấu hình khóa API.',
        products: [],
        source: 'catalog',
      };
    }
    if (/giam gia|khuyen mai|uu dai|voucher|ma giam|co ma nao/.test(question)) {
      const offers = await listPublicOffers(this.database.client);
      const codes = offers
        .slice(0, 3)
        .map(({ code, percent }) => `${code} giảm ${percent}%`)
        .join(', ');
      return {
        reply: codes
          ? `Mã đang có: ${codes}. Mở mục Mã giảm giá để xem sản phẩm, màu và cỡ áp dụng.`
          : 'Hiện chưa có mã giảm giá dùng được. Bạn có thể kiểm tra lại trong mục Mã giảm giá.',
        products: [],
        source: 'catalog',
      };
    }
    if (hasTerm(raw, 'dia chi') && !hasTerm(raw, 'don hang')) {
      return {
        reply:
          'Mở Hồ sơ → Sổ địa chỉ giao hàng để xem thông tin đã lưu. Để ghim vị trí hiện tại, mở bản đồ và bấm “Dùng vị trí của tôi”.',
        products: [],
        source: 'catalog',
      };
    }
    if (/doi tra|hoan tien|tra hang|doi size|doi hang/.test(question))
      return {
        reply:
          'Mở Đơn hàng, chọn đơn đã giao rồi vào Đổi trả sau khi giao. Chọn món cần đổi hoặc trả, ghi lý do và cỡ muốn đổi nếu có. Cửa hàng sẽ xem xét yêu cầu.',
        products: [],
        source: 'catalog',
      };
    if (/don hang|ma don/.test(question))
      return {
        reply:
          'Hãy mở Đơn hàng sau khi đăng nhập để xem các đơn thuộc tài khoản của bạn.',
        products: [],
        source: 'catalog',
      };
    if (/thanh toan|van chuyen|giao hang|phi ship/.test(question))
      return {
        reply:
          'Cửa hàng hỗ trợ trả tiền khi nhận hàng. Sau khi chọn địa chỉ, bạn có thể kiểm tra tổng dự kiến trên trang thanh toán.',
        products: [],
        source: 'catalog',
      };

    if (/^(?:xin chao|chao ban|chao|hello|hi)[!. ]*$/.test(question.trim())) {
      return {
        reply:
          'Chào bạn! Mình có thể tìm đồ theo dịp, màu, cỡ và ngân sách. Bạn đang tìm món gì?',
        products: [],
        source: 'catalog',
      };
    }

    const currentWords = recognizedWords(raw);
    const currentGarments = currentWords.filter(([term]) => GARMENTS.has(term));
    const currentAudience = requestedAudience(raw);
    const size = (text: string) =>
      /\b(?:size|cỡ)\s*[:=]?\s*([a-z0-9][a-z0-9-]{0,11})\b/i
        .exec(text.toLocaleLowerCase('vi'))?.[1]
        ?.toUpperCase();
    const explicitFollowUp =
      /^(?:con|neu|the|doi sang|van|co mau|co size|co co)\b/.test(
        question.trim(),
      );
    const followUp = Boolean(
      previous &&
      (explicitFollowUp ||
        (!currentGarments.length &&
          !currentAudience &&
          (currentWords.some(
            ([term]) => TONES.has(term) || FABRICS.has(term),
          ) ||
            size(raw) ||
            budgetLimit(raw)))),
    );
    const priorWords = followUp ? recognizedWords(previous!) : [];
    const words = [
      ...currentWords,
      ...priorWords.filter(
        ([term]) =>
          !currentWords.some(
            ([current]) =>
              current === term ||
              [GARMENTS, TONES, FABRICS].some(
                (group) => group.has(current) && group.has(term),
              ),
          ),
      ),
    ];
    const audience =
      currentAudience ?? (followUp ? requestedAudience(previous!) : undefined);
    const currentOccasion =
      hasTerm(raw, 'di choi') || hasTerm(raw, 'di dao')
        ? 'outing'
        : hasTerm(raw, 'cong so') || hasTerm(raw, 'di lam')
          ? 'office'
          : undefined;
    const outing =
      currentOccasion === 'outing' ||
      (!currentOccasion && followUp && hasTerm(previous!, 'di choi'));
    const office =
      currentOccasion === 'office' ||
      (!currentOccasion && followUp && hasTerm(previous!, 'cong so'));
    const garmentTerms = words
      .map(([term]) => term)
      .filter((term) => GARMENTS.has(term));
    const winter =
      hasTerm(raw, 'mua dong') ||
      hasTerm(raw, 'troi lanh') ||
      hasTerm(raw, 'giu am') ||
      (!hasTerm(raw, 'mua he') && followUp && hasTerm(previous!, 'mua dong'));
    const wardrobe = garmentTerms.filter(
      (term) =>
        !garmentTerms.some(
          (other) =>
            other !== term &&
            (other.startsWith(term + ' ') ||
              (term === 'ao' && ['so mi', 'khoac', 'hoodie'].includes(other)) ||
              (term === 'quan' && ['jean', 'jeans'].includes(other))),
        ),
    );
    const colors = words
      .map(([term]) => term)
      .filter((term) => TONES.has(term));
    const fabrics = words
      .map(([term]) => term)
      .filter((term) => FABRICS.has(term));
    const maximum =
      budgetLimit(raw) ?? (followUp ? budgetLimit(previous!) : undefined);
    const requestedSize = size(raw) ?? (followUp ? size(previous!) : undefined);
    const context = [
      ...words
        .filter(
          ([term]) =>
            wardrobe.includes(term) ||
            colors.includes(term) ||
            fabrics.includes(term),
        )
        .map(([, label]) => label),
      audience && 'cho ' + AUDIENCE_LABEL[audience],
      outing ? 'đi chơi' : office ? 'công sở' : undefined,
      winter && 'mùa đông',
      maximum === undefined ? undefined : 'dưới ' + maximum + ' VND',
      requestedSize && 'size ' + requestedSize,
    ]
      .filter(Boolean)
      .join(', ');
    if (
      !winter &&
      !words.length &&
      !audience &&
      !outing &&
      !office &&
      !requestedSize &&
      maximum === undefined
    ) {
      return {
        reply:
          'Mình chưa xác định được món bạn muốn tìm. Bạn muốn tìm áo, quần hay váy? Hãy thêm màu, chất liệu hoặc ngân sách, ví dụ “áo sơ mi trắng dưới 400 nghìn”. Với một câu hỏi khác về đơn hàng, giao hàng hoặc giảm giá, hãy nêu rõ chủ đề.',
        products: [],
        source: 'catalog',
      };
    }
    const variants = {
      ...IN_STOCK,
      ...(requestedSize ? { size: requestedSize } : {}),
      ...(colors.length
        ? {
            OR: words
              .filter(([term]) => colors.includes(term))
              .map(([, label]) => ({
                color: { contains: label },
              })),
          }
        : {}),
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
          ? [
              { name: { contains: token } },
              ...(['jean', 'jeans'].includes(term)
                ? [{ name: { contains: 'quần bò' } }]
                : []),
            ]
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
        ...(audience ? { targetAudience: { in: [audience, 'UNISEX'] } } : {}),
        ...(textConditions.length ? { OR: textConditions } : {}),
      },
      include: {
        ...SHOP_PRODUCT_RELATIONS,
        variants: { ...SHOP_PRODUCT_RELATIONS.variants, where: variants },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 120,
    });
    const matching = rows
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
          (!winter || winterReason(product)) &&
          (audience !== 'MEN' ||
            wardrobe.some((term) => term === 'vay' || term === 'dam') ||
            (!hasTerm(product.name, 'vay') && !hasTerm(product.name, 'dam'))) &&
          (!wardrobe.length ||
            wardrobe.some(
              (term) =>
                hasTerm(product.name, term) ||
                (['jean', 'jeans'].includes(term) &&
                  hasTerm(product.name, 'quan bo')),
            )) &&
          fabrics.every((term) => hasTerm(description, term))
        );
      });
    const occasionTerms = outing
      ? ['ao thun', 'so mi', 'hoodie', 'jeans', 'jean', 'denim', 'quan short']
      : office
        ? ['so mi', 'quan tay', 'blazer', 'chan vay', 'linen']
        : [];
    const score = (product: (typeof matching)[number]) =>
      Number(Boolean(audience && product.targetAudience === audience)) +
      occasionTerms.reduce(
        (total, term) =>
          total +
          Number(hasTerm(`${product.name} ${product.description}`, term)),
        0,
      );
    const matches = matching.sort((a, b) => score(b) - score(a)).slice(0, 12);
    if (!matches.length) {
      return {
        context,
        reply: winter
          ? 'Chưa có mẫu giữ ấm còn hàng khớp các lựa chọn này. Bạn có thể thử màu khác, bỏ bớt điều kiện hoặc tăng ngân sách.'
          : requestedSize
            ? 'Chưa tìm thấy cỡ ' +
              requestedSize +
              ' còn hàng và khớp các yêu cầu. Bạn có thể đổi cỡ hoặc nới bộ lọc.'
            : audience
              ? `Chưa có sản phẩm ${AUDIENCE_LABEL[audience]} phù hợp với yêu cầu và còn hàng. Bạn có thể đổi màu, kiểu hoặc ngân sách.`
              : 'Chưa tìm thấy sản phẩm còn hàng khớp yêu cầu. Bạn có thể đổi màu, chất liệu hoặc tăng ngân sách.',
        products: [],
        source: 'catalog',
      };
    }
    if (winter) {
      const warm = matches.slice(0, 3);
      return {
        context,
        reply: warm
          .map((product) => `${product.name} ${winterReason(product)}.`)
          .join(' '),
        products: warm.map((product) => catalogProduct(product)),
        source: 'catalog',
      };
    }
    if (outing && !wardrobe.length) {
      const tops = matches.filter(({ name }) =>
        ['ao thun', 'so mi', 'hoodie', 'ao khoac'].some((term) =>
          hasTerm(name, term),
        ),
      );
      const bottoms = matches.filter(({ name }) =>
        [
          'quan jeans',
          'quan jean',
          'quan short',
          'quan ong rong',
          'chan vay',
        ].some((term) => hasTerm(name, term)),
      );
      for (const top of tops) {
        const bottom = bottoms.find(
          (item) =>
            item.id !== top.id &&
            (maximum === undefined ||
              top.variants[0].price.add(item.variants[0].price).lte(maximum)),
        );
        if (!bottom) continue;
        return {
          reply: `Bạn có thể phối ${top.name} với ${bottom.name} để đi chơi. Cả hai món đang còn hàng.`,
          context,
          products: [catalogProduct(top), catalogProduct(bottom)],
          source: 'catalog',
        };
      }
    }
    const selection = allowGroq
      ? await this.groq.select(
          [
            ...words.map(([, label]) => label),
            ...(audience ? [`Dành cho ${AUDIENCE_LABEL[audience]}`] : []),
          ].join(', '),
          matches.map((product) => ({
            id: product.id.toString(),
            name: product.name,
            material: product.material ?? undefined,
            price: product.variants[0].price.toFixed(2),
            colors: [
              ...new Set(product.variants.map(({ color }) => color)),
            ].slice(0, 8),
            sizes: [...new Set(product.variants.map(({ size }) => size))].slice(
              0,
              8,
            ),
            description: product.description.slice(0, 180),
          })),
        )
      : undefined;
    const byId = new Map(
      matches.map((product) => [product.id.toString(), product]),
    );
    const selected = selection
      ? selection.productIds.flatMap((id) => byId.get(id) ?? [])
      : matches.slice(0, 4);
    return {
      reply: selection?.advice
        ? SHOP_ADVICE[selection.advice]
        : outing && audience
          ? 'Đây là các món còn hàng phù hợp để đi chơi. Bạn có thể thêm màu, loại đồ hoặc ngân sách để thu hẹp lựa chọn.'
          : 'Đây là các mẫu đang có trong cửa hàng theo yêu cầu của bạn.',
      context,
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
