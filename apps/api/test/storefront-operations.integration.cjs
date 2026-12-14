require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { before, after, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { PrismaMariaDb } = require('@prisma/adapter-mariadb');
const { hash } = require('argon2');
const { AppModule } = require('../dist/app.module');
const { configureHttp } = require('../dist/http');
const { PrismaClient } = require('../dist/generated/prisma/client');

const origin = 'https://fashioncommerce.example.test';
const password = randomBytes(24).toString('hex');
let db;
let app;
let base;
let admin;
let buyer;
let shirtId;
let buyerId;
let otherBuyerId;
let shirtSku;

before(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  assert.equal(url.protocol, 'mysql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/fashioncommerce_[a-z0-9_]+_test$/);
  assert(
    url.port && !['3306', '3307'].includes(url.port),
    'Use an isolated test port',
  );
  process.env.AUTH_WEB_ORIGIN = origin;
  db = new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname,
      port: Number(url.port),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
    }),
  });
  const passwordHash = await hash(password);
  const makeUser = (email, role) =>
    db.user.create({ data: { email, role, passwordHash, status: 'ACTIVE' } });
  const adminUser = await makeUser('ops-admin@example.test', 'ADMIN');
  const buyerUser = await makeUser('ops-customer@example.test', 'CUSTOMER');
  const otherBuyer = await makeUser('ops-other@example.test', 'CUSTOMER');
  buyerId = buyerUser.id;
  otherBuyerId = otherBuyer.id;
  const category = await db.category.create({
    data: { name: 'Dạo phố', slug: 'ops-casual', status: 'ACTIVE' },
  });
  const product = (name, slug, audience, variants) =>
    db.product.create({
      data: {
        name,
        slug,
        description: 'Mẫu thử nghiệm',
        targetAudience: audience,
        categoryId: category.id,
        status: 'ACTIVE',
        variants: { create: variants },
      },
      include: { variants: true },
    });
  const variant = (sku, size, color, stockQuantity) => ({
    sku,
    size,
    color,
    stockQuantity,
    status: 'ACTIVE',
    price: '100000.00',
  });
  const shirt = await product('Áo Sơ Mi Linen Đen', 'ops-shirt', 'MEN', [
    variant('OPS_SHIRT-M', 'M', 'Đen', 3),
    variant('OPS_SHIRT-L', 'L', 'Trắng Ngà', 0),
  ]);
  await db.productImage.create({
    data: {
      productId: shirt.id,
      storageKey: 'fixtures/shirt-front.jpg',
      altText: 'Mặt trước áo thử',
      sortOrder: 0,
    },
  });
  shirtId = String(shirt.id);
  shirtSku = shirt.variants.find(({ size }) => size === 'M');
  await product('Đầm Đen', 'ops-dress', 'WOMEN', [
    variant('OPS-DRESS-S', 'S', 'Đen', 8),
  ]);
  await product('Quần Linen Sợi Mịn', 'ops-chino', 'MEN', [
    variant('OPS-PANTS-L', 'L', 'Đen', 8),
  ]);
  await db.wishlistItem.create({
    data: { userId: buyerId, productId: shirt.id },
  });
  app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  base = (await app.getUrl()) + '/api/v1';
  admin = await login(adminUser.email);
  buyer = await login(buyerUser.email);
});

after(async () => {
  try {
    await app?.close();
  } finally {
    await db?.$disconnect();
  }
});

// Giữ cookie và CSRF trong phiên kiểm thử.
async function login(email) {
  const response = await fetch(base + '/auth/web/login', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200);
  const { csrfToken } = await response.json();
  return {
    origin,
    cookie: response.headers.get('set-cookie').split(';')[0],
    'x-csrf-token': csrfToken,
  };
}

// Đọc response OpenAPI và xác nhận status.
async function read(path, status = 200, headers = {}) {
  const response = await fetch(base + path, { headers });
  assert.equal(response.status, status, path);
  return response.json();
}

// Gọi luồng tra cứu công khai để ca test không phát sinh lượt Groq.
async function chat(message, context) {
  const response = await fetch(base + '/shopping/catalog-chat', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ message, context }),
  });
  assert.equal(response.status, 200);
  return response.json();
}

test('catalog and autocomplete agree for unaccented, reordered Vietnamese and filter one SKU', async () => {
  const q = encodeURIComponent('linen  so mi den');
  const list = await read(
    '/products?q=' +
      q +
      '&audience=MEN&size=M&color=' +
      encodeURIComponent('Đen') +
      '&inStock=true',
  );
  const suggestions = await read('/shopping/suggestions?q=' + q);
  assert.deepEqual(
    list.items.map(({ id }) => id),
    [shirtId],
  );
  assert.deepEqual(
    suggestions.map(({ id }) => id),
    [shirtId],
  );
  assert.deepEqual(
    (await read('/products?q=so%20mi')).items.map(({ id }) => id),
    [shirtId],
  );
  assert.equal(list.items[0].variants[0].sku, 'OPS_SHIRT-M');
  assert.equal((await read('/products?q=%25')).total, 0);
  assert.equal((await read('/products?q=OPS_SHIRT-M')).items[0].id, shirtId);
  assert.equal(
    (
      await read(
        '/products?audience=WOMEN&color=' + encodeURIComponent('Trắng Ngà'),
      )
    ).total,
    0,
  );
  const facets = await read('/products/facets');
  assert(facets.colors.includes('Trắng Ngà'));
  assert(facets.sizes.includes('L'));
  assert.equal(
    Object.values(facets.categoryCovers)[0].altText,
    'Mặt trước áo thử',
  );
  const suggestionsForBuyer = await read('/shopping/for-you', 200, buyer);
  assert(suggestionsForBuyer.some(({ id }) => id === shirtId));
});

test('guest chat keeps men and budget after a follow-up and rejects an unavailable size', async () => {
  const first = await chat('Gợi ý đồ đi chơi cho nam dưới 150 nghìn');
  const second = await chat('Còn màu đen thì sao?', first.context);
  assert.equal(second.source, 'catalog');
  assert(second.products.length > 0);
  assert(
    second.products.every(({ targetAudience }) => targetAudience === 'MEN'),
  );
  assert(
    second.products[0].variants.every(
      ({ color, price }) => color === 'Đen' && Number(price) <= 150000,
    ),
  );
  const size = await chat('Còn size 9XL?', second.context);
  assert.equal(size.products.length, 0);
  assert.match(size.reply, /9XL/);
});

test('admin filters by SKU and stock, reports exact COD and counts previously delivered buyers', async () => {
  const day = 86_400_000;
  const makeOrder = async (userId, age, status, quantity) => {
    await db.order.create({
      data: {
        userId,
        status,
        createdAt: new Date(Date.now() - age * day),
        subtotal: quantity * 100000,
        shippingFee: 0,
        total: quantity * 100000,
        addressSnapshot: {},
        idempotencyKey: randomBytes(12).toString('hex'),
        requestFingerprint: '0'.repeat(64),
        payment: {
          create: {
            status: status === 'DELIVERED' ? 'PAID' : 'UNPAID',
            method: 'COD',
            idempotencyKey: randomBytes(12).toString('hex'),
          },
        },
        items: {
          create: {
            variantId: shirtSku.id,
            skuSnapshot: shirtSku.sku,
            nameSnapshot: 'Áo Sơ Mi Linen Đen',
            sizeSnapshot: 'M',
            colorSnapshot: 'Đen',
            unitPrice: 100000,
            quantity,
            lineTotal: quantity * 100000,
          },
        },
      },
    });
  };
  await makeOrder(buyerId, 10, 'DELIVERED', 1);
  await makeOrder(buyerId, 1, 'DELIVERED', 2);
  await makeOrder(otherBuyerId, 2, 'DELIVERED', 1);
  await makeOrder(otherBuyerId, 1, 'CANCELLED', 5);

  const previousSignIn = new Date(Date.now() - 9 * day);
  await db.session.create({
    data: {
      userId: buyerId,
      tokenHash: '0'.repeat(64),
      createdAt: previousSignIn,
      expiresAt: new Date(previousSignIn.getTime() + day),
      lastSeenAt: previousSignIn,
    },
  });

  const low = await read('/admin/products?stock=LOW&q=OPS_SHIRT-M', 200, admin);
  assert.equal(low.total, 1);
  assert.deepEqual(
    low.items[0].variants.map(({ sku }) => sku),
    ['OPS_SHIRT-M'],
  );
  assert.equal(
    (await read('/admin/products?stock=OUT&q=OPS_SHIRT-M', 200, admin)).total,
    0,
  );
  const report = await read('/admin/reports/sales?days=7', 200, admin);
  assert.equal(report.rows.length, 7);
  assert.equal(report.orders, 3);
  assert.equal(report.delivered, 2);
  assert.equal(report.sales, '300000.00');
  assert.deepEqual([report.customers, report.repeatCustomers], [2, 1]);
  assert.equal(report.top[0].units, 3);
  assert.match(report.top[0].imageUrl, /^\/api\/v1\/admin\/products\//);
  assert.equal(report.featured[0].name, 'Áo Sơ Mi Linen Đen');
  assert.equal(
    report.rows.reduce((sum, day) => sum + day.cancelled, 0),
    1,
  );
  assert.equal(
    report.rows.reduce((sum, day) => sum + day.signIns, 0),
    1,
  );
  assert.equal(
    report.rows.reduce((sum, day) => sum + day.newCustomers, 0),
    2,
  );
  assert.deepEqual([report.signIns, report.repeatSignIns], [1, 1]);
  assert.deepEqual([report.stock.low, report.stock.out], [1, 1]);
  assert.equal(
    (await read('/admin/reports/sales?days=30', 200, admin)).sales,
    '400000.00',
  );
  await read('/admin/reports/sales?days=365', 400, admin);
  await read('/admin/reports/sales?days=7', 403, buyer);
});

test('chỉ quản trị được đổi mã và phiên khách thấy cập nhật của cùng SKU', async () => {
  const path = '/admin/offers/' + shirtSku.id;
  const offer = { code: 'NS-SHIRT25', percent: 25, validDays: 30, maxUses: 3 };
  const put = (headers) =>
    fetch(base + path, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(offer),
    });
  assert.equal((await put(buyer)).status, 403);
  assert.equal((await put(admin)).status, 200);
  const publicOffers = await read('/offers');
  assert(
    publicOffers.some(
      ({ code, sku }) => code === offer.code && sku === shirtSku.sku,
    ),
  );
  assert.equal(
    (await fetch(base + path, { method: 'DELETE', headers: admin })).status,
    204,
  );
  assert(!(await read('/offers')).some(({ code }) => code === offer.code));
});

test('sắp xếp bán chạy và lọc theo mùa đều dùng được với tìm kiếm', async () => {
  const popular = await read('/products?sort=POPULAR&q=OPS_SHIRT-M');
  assert.equal(popular.items[0].id, shirtId);
  const winter = await read('/products?season=winter&q=OPS_SHIRT-M');
  assert.equal(winter.total, 0);
});

test('áo khoác mùa đông chỉ trả mẫu có thông tin giữ ấm và giữ mùa khi hỏi tiếp về màu', async () => {
  const category = await db.category.create({
    data: { name: 'Áo khoác thử', slug: 'ops-winter', status: 'ACTIVE' },
  });
  for (const [suffix, name, description] of [
    ['puffer', 'Áo Khoác Phao Đỏ', 'Áo chần bông giữ ấm'],
    ['denim', 'Áo Khoác Denim Đỏ', 'Dáng ngắn, chất vải bò thông thường'],
  ]) {
    await db.product.create({
      data: {
        categoryId: category.id,
        slug: 'ops-' + suffix,
        name,
        description,
        status: 'ACTIVE',
        variants: {
          create: {
            sku: 'OPS-WINTER-' + suffix,
            size: 'M',
            color: 'Đỏ',
            price: '100000.00',
            stockQuantity: 2,
            status: 'ACTIVE',
          },
        },
      },
    });
  }
  const first = await chat('áo khoác mùa đông');
  const followUp = await chat('có màu đỏ không?', first.context);
  for (const result of [first, followUp]) {
    assert.deepEqual(
      result.products.map(({ name }) => name),
      ['Áo Khoác Phao Đỏ'],
    );
    assert.match(result.reply, /giữ ấm/);
  }
});

test('mua lại một phần chỉ thêm số lượng đã chọn và từ chối dòng của đơn khác', async () => {
  const order = await db.order.findFirstOrThrow({
    where: { userId: buyerId, items: { some: { quantity: 2 } } },
    include: { items: true },
  });
  const foreign = await db.orderItem.findFirstOrThrow({
    where: { order: { userId: otherBuyerId } },
  });
  const valid = String(order.items[0].id);
  const reorder = (items) =>
    fetch(base + '/orders/' + order.id + '/reorder', {
      method: 'POST',
      headers: { ...buyer, 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    });
  assert.equal(
    (
      await reorder([
        { orderItemId: valid, quantity: 1 },
        { orderItemId: String(foreign.id), quantity: 1 },
      ])
    ).status,
    400,
  );
  assert.equal(
    (await reorder([{ orderItemId: valid, quantity: 3 }])).status,
    400,
  );
  assert.equal((await reorder([])).status, 400);
  assert.equal((await read('/cart', 200, buyer)).items.length, 0);
  const response = await reorder([{ orderItemId: valid, quantity: 1 }]);
  assert.equal(response.status, 200);
  assert.deepEqual(
    (await response.json()).items.map(({ variantId, quantity }) => [
      variantId,
      quantity,
    ]),
    [[String(shirtSku.id), 1]],
  );
});
