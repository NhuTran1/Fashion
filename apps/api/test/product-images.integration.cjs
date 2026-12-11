require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtemp, readdir, rm } = require('node:fs/promises');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { PrismaMariaDb } = require('@prisma/adapter-mariadb');
const { argon2id, hash } = require('argon2');
const { encode: encodeJpeg } = require('jpeg-js');
const { PNG } = require('pngjs');
const { AppModule } = require('../dist/app.module');
const { configureHttp } = require('../dist/http');
const { PrismaClient } = require('../dist/generated/prisma/client');

const origin = 'https://fashioncommerce.example.test';
const password = randomBytes(24).toString('hex');
const rgba = Buffer.from([0x23, 0x45, 0x67, 0xff]);
const png = PNG.sync.write({ width: 1, height: 1, data: rgba });
const jpeg = encodeJpeg({ width: 1, height: 1, data: rgba }, 90).data;
let app;
let db;
let databaseOptions;
let base;
let imageDir;
let admin;
let customer;
let actorId;
let publicProductId;
let hiddenProductId;
let firstImage;
let storedKey;

before(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  assert.equal(url.protocol, 'mysql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/fashioncommerce_[a-z0-9_]+_test$/);
  assert(
    url.port && !['3306', '3307'].includes(url.port),
    'Use an isolated test port',
  );

  imageDir = await mkdtemp(join(tmpdir(), 'fashioncommerce-m406-images-'));
  process.env.PRODUCT_IMAGE_DIR = imageDir;
  process.env.AUTH_WEB_ORIGIN = origin;
  databaseOptions = {
    host: url.hostname,
    port: Number(url.port),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.slice(1),
  };
  db = new PrismaClient({
    adapter: new PrismaMariaDb({ ...databaseOptions, connectionLimit: 2 }),
  });
  const adminEmail = 'admin-m406@example.test';
  const customerEmail = 'customer-m406@example.test';
  const stored = await db.user.create({
    data: {
      email: adminEmail,
      passwordHash: await hash(password, { type: argon2id }),
      role: 'ADMIN',
      status: 'ACTIVE',
    },
  });
  actorId = stored.id;
  const category = await db.category.create({
    data: { name: 'Image fixtures', slug: 'm406-images', status: 'ACTIVE' },
  });
  for (const status of ['ACTIVE', 'INACTIVE']) {
    const product = await db.product.create({
      data: {
        categoryId: category.id,
        name: 'Image test ' + status,
        slug: 'm406-' + status.toLowerCase(),
        description: '',
        status,
        variants: {
          create: {
            sku: 'M406-' + status,
            size: 'M',
            color: 'Black',
            price: '179000.00',
            status: 'ACTIVE',
          },
        },
      },
    });
    if (status === 'ACTIVE') publicProductId = product.id.toString();
    else hiddenProductId = product.id.toString();
  }
  await startApp();
  assert.equal(
    (
      await request('/auth/register', {
        method: 'POST',
        json: { email: customerEmail, password },
      })
    ).status,
    201,
  );
  admin = await login(adminEmail);
  customer = await login(customerEmail);
});

after(async () => {
  try {
    await app?.close();
  } finally {
    try {
      await db?.$disconnect();
    } finally {
      if (imageDir) {
        const target = resolve(imageDir);
        assert.equal(dirname(target), resolve(tmpdir()));
        assert(basename(target).startsWith('fashioncommerce-m406-images-'));
        await rm(target, { recursive: true, force: true });
      }
    }
  }
});

// Khởi tạo lại API để xác minh thư mục ảnh tồn tại qua lần khởi động mới.
async function startApp() {
  app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
}

// Gửi HTTP tới API tạm và tự đặt content type khi dùng JSON.
function request(path, { method = 'GET', headers = {}, json, form } = {}) {
  const url = path.startsWith('/api/v1/')
    ? base + path
    : base + '/api/v1' + path;
  return fetch(url, {
    method,
    headers: {
      ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
  });
}

// Lấy thông tin phiên trong bộ nhớ để kiểm tra đúng quyền qua HTTP.
async function login(email) {
  const response = await request('/auth/web/login', {
    method: 'POST',
    headers: { Origin: origin },
    json: { email, password },
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  const { csrfToken } = await response.json();
  assert(Boolean(cookie && csrfToken));
  const read = { Cookie: cookie, Origin: origin };
  return { read, write: { ...read, 'X-CSRF-Token': csrfToken } };
}

// Gửi multipart thật với tên và MIME theo từng ca kiểm thử.
function upload(
  productId,
  bytes,
  filename,
  mime,
  headers = admin.write,
  field = 'file',
) {
  const form = new FormData();
  form.append(field, new Blob([bytes], { type: mime }), filename);
  return request(imagesPath(productId) + '/upload', {
    method: 'POST',
    headers,
    form,
  });
}

function imagesPath(productId) {
  return '/admin/products/' + productId + '/images';
}

function publicUrl(productId, imageId) {
  return '/api/v1/products/' + productId + '/images/' + imageId + '/file';
}

// Đối chiếu status và lỗi công khai theo contract.
async function expectStatus(response, status, code) {
  assert.equal(response.status, status);
  if (status === 204) return assert.equal(await response.text(), '');
  const result = await response.json();
  if (code) {
    assert.equal(result.code, code);
    assert.ok(result.requestId);
  }
  return result;
}

// Đối chiếu kiểu nội dung và bytes mà API thực sự phục vụ.
async function expectImage(response, mime, bytes) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), mime);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
}

test('uploads PNG and JPEG and serves linked catalog URLs after API restart', async () => {
  firstImage = await expectStatus(
    await upload(publicProductId, png, 'demo.png', 'image/png'),
    201,
  );
  const secondImage = await expectStatus(
    await upload(publicProductId, jpeg, 'demo.jpeg', 'image/jpeg'),
    201,
  );
  const metadata = await db.productImage.findUniqueOrThrow({
    where: { id: BigInt(firstImage.id) },
  });
  storedKey = metadata.storageKey;
  assert.match(storedKey, /^[0-9a-f-]{36}\.png$/);
  assert.deepEqual((await readdir(imageDir)).length, 2);
  assert.equal(
    await db.adminAuditLog.count({
      where: {
        actorUserId: actorId,
        targetType: 'PRODUCT_IMAGE',
        action: 'CREATE',
      },
    }),
    2,
  );

  await app.close();
  app = undefined;
  await startApp();

  await expectImage(
    await request(firstImage.url, { headers: admin.read }),
    'image/png',
    png,
  );
  await expectImage(
    await request(publicUrl(publicProductId, secondImage.id)),
    'image/jpeg',
    jpeg,
  );
  const detail = await expectStatus(
    await request('/products/' + publicProductId),
    200,
  );
  const list = await expectStatus(
    await request('/products?q=m406-active'),
    200,
  );
  assert.deepEqual(
    detail.images.map(({ url }) => url),
    [
      publicUrl(publicProductId, firstImage.id),
      publicUrl(publicProductId, secondImage.id),
    ],
  );
  assert.deepEqual(list.items[0].images, detail.images);
  await expectStatus(
    await request(publicUrl(hiddenProductId, firstImage.id)),
    404,
    'NOT_FOUND',
  );
});

test('validates image metadata, safeguards unpublished previews and unpublishes unlinked images', async () => {
  const path = imagesPath(hiddenProductId);
  const linked = await expectStatus(
    await request(path, {
      method: 'POST',
      headers: admin.write,
      json: {
        storageKey: storedKey,
        altText: 'Ảnh trước xuất bản',
        sortOrder: 2,
      },
    }),
    201,
  );
  const updated = await expectStatus(
    await request(path + '/' + linked.id, {
      method: 'PATCH',
      headers: admin.write,
      json: { sortOrder: 1 },
    }),
    200,
  );
  assert.equal(updated.sortOrder, 1);
  const rows = await expectStatus(
    await request(path, { headers: admin.read }),
    200,
  );
  assert.deepEqual(rows, [updated]);
  await expectStatus(
    await request(publicUrl(hiddenProductId, linked.id)),
    404,
    'NOT_FOUND',
  );
  await expectImage(
    await request(updated.url, { headers: admin.read }),
    'image/png',
    png,
  );
  await expectStatus(
    await request(updated.url, { headers: customer.read }),
    403,
    'FORBIDDEN',
  );
  await expectStatus(
    await request(path, {
      method: 'POST',
      headers: admin.write,
      json: { storageKey: '../outside.png' },
    }),
    400,
    'VALIDATION_ERROR',
  );
  await expectStatus(
    await request(path, {
      method: 'POST',
      headers: admin.write,
      json: { storageKey: '00000000-0000-4000-8000-000000000000.png' },
    }),
    409,
    'RESOURCE_CONFLICT',
  );
  await expectStatus(
    await request(path + '/' + linked.id, {
      method: 'DELETE',
      headers: admin.write,
    }),
    204,
  );
  await expectStatus(
    await request(updated.url, { headers: admin.read }),
    404,
    'NOT_FOUND',
  );
  await expectImage(
    await request(publicUrl(publicProductId, firstImage.id)),
    'image/png',
    png,
  );
});

test('rejects wrong MIME, oversized or corrupt images, paths and requests without Admin CSRF', async () => {
  await expectStatus(
    await upload(publicProductId, png, 'demo.png', 'image/png', customer.write),
    403,
    'FORBIDDEN',
  );
  await expectStatus(
    await upload(publicProductId, png, 'demo.png', 'image/png', admin.read),
    403,
    'CSRF_INVALID',
  );
  await expectStatus(
    await upload(publicProductId, png, 'demo.jpg', 'image/jpeg'),
    415,
    'UNSUPPORTED_MEDIA_TYPE',
  );
  await expectStatus(
    await upload(publicProductId, png, 'demo.png', 'image/jpeg'),
    415,
    'UNSUPPORTED_MEDIA_TYPE',
  );
  await expectStatus(
    await upload(
      publicProductId,
      png.subarray(0, 24),
      'broken.png',
      'image/png',
    ),
    400,
    'VALIDATION_ERROR',
  );
  const corrupt = Buffer.from(png);
  corrupt[corrupt.length - 1] ^= 1;
  await expectStatus(
    await upload(publicProductId, corrupt, 'corrupt.png', 'image/png'),
    400,
    'VALIDATION_ERROR',
  );
  await expectStatus(
    await upload(publicProductId, png, '../outside.png', 'image/png'),
    400,
    'VALIDATION_ERROR',
  );
  await expectStatus(
    await upload(
      publicProductId,
      Buffer.alloc(5 * 1024 * 1024 + 1),
      'large.png',
      'image/png',
    ),
    413,
    'PAYLOAD_TOO_LARGE',
  );
  await expectStatus(
    await upload(
      publicProductId,
      png,
      'demo.png',
      'image/png',
      admin.write,
      'wrongField',
    ),
    400,
    'VALIDATION_ERROR',
  );
  assert.equal((await readdir(imageDir)).length, 2);
});

test('removes the new file when inserting audit fails and rolls back metadata', async () => {
  const beforeFiles = (await readdir(imageDir)).sort();
  const beforeRows = await db.productImage.count({
    where: { productId: BigInt(publicProductId) },
  });
  const requireFromAdapter = createRequire(
    require.resolve('@prisma/adapter-mariadb'),
  );
  const { createConnection } = requireFromAdapter('mariadb');
  const ddl = await createConnection(databaseOptions);
  try {
    await ddl.query(
      "CREATE TRIGGER m406_reject_image_audit BEFORE INSERT ON admin_audit_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'M4-06 image audit test failure'",
    );
    try {
      await expectStatus(
        await upload(publicProductId, png, 'rollback.png', 'image/png'),
        500,
        'INTERNAL_ERROR',
      );
      assert.deepEqual((await readdir(imageDir)).sort(), beforeFiles);
      assert.equal(
        await db.productImage.count({
          where: { productId: BigInt(publicProductId) },
        }),
        beforeRows,
      );
    } finally {
      await ddl.query('DROP TRIGGER m406_reject_image_audit');
    }
  } finally {
    await ddl.end();
  }
});

test('admin saves a garment draft, uploads a color label, publishes it, and sees the stored image in the catalog', async () => {
  const category = await expectStatus(
    await request('/admin/categories', {
      method: 'POST',
      headers: admin.write,
      json: {
        name: 'Quần',
        slug: 'catalog-publish-category',
        status: 'ACTIVE',
      },
    }),
    201,
  );

  const product = await expectStatus(
    await request('/admin/products', {
      method: 'POST',
      headers: admin.write,
      json: {
        name: 'Quần ống suông',
        slug: 'catalog-publish-pants',
        categoryId: category.id,
        description: 'Quần thử nghiệm',
        material: 'Cotton',
        careInstructions: 'Giặt lạnh và phơi ngang',
        status: 'INACTIVE',
      },
    }),
    201,
  );
  const publicPath = '/products/' + product.id;
  const adminPath = '/admin/products/' + product.id;
  await expectStatus(await request(publicPath), 404, 'NOT_FOUND');

  await expectStatus(
    await request(adminPath + '/variants', {
      method: 'POST',
      headers: admin.write,
      json: {
        sku: 'PUBLISH-PANTS-M-BLACK',
        size: 'M',
        color: 'Đen',
        price: '280000.00',
        status: 'ACTIVE',
      },
    }),
    201,
  );

  const form = new FormData();
  form.append('altText', 'Chính diện | Đen');
  form.append('file', new Blob([png], { type: 'image/png' }), 'pants.png');
  const image = await expectStatus(
    await request(imagesPath(product.id) + '/upload', {
      method: 'POST',
      headers: admin.write,
      form,
    }),
    201,
  );
  assert.equal(image.altText, 'Chính diện | Đen');
  await expectImage(
    await request(image.url, { headers: admin.read }),
    'image/png',
    png,
  );
  await expectStatus(
    await request(publicUrl(product.id, image.id)),
    404,
    'NOT_FOUND',
  );

  await expectStatus(
    await request(adminPath, {
      method: 'PATCH',
      headers: admin.write,
      json: { status: 'ACTIVE', sizeGuide: 'M · Eo 72 cm, dài 96 cm' },
    }),
    200,
  );
  const detail = await expectStatus(await request(publicPath), 200);
  const list = await expectStatus(
    await request('/products?q=PUBLISH-PANTS-M-BLACK'),
    200,
  );
  assert.equal(list.items[0].id, product.id);
  assert.equal(detail.material, 'Cotton');
  assert.equal(detail.careInstructions, 'Giặt lạnh và phơi ngang');
  assert.equal(detail.sizeGuide, 'M · Eo 72 cm, dài 96 cm');
  assert.deepEqual(detail.images, list.items[0].images);
  assert.equal(detail.images[0].altText, 'Chính diện | Đen');
  await expectImage(await request(detail.images[0].url), 'image/png', png);
});

test('wishlist is private, persists between login sessions and hides unpublished products', async () => {
  const productPath = '/wishlist/' + publicProductId;
  const guest = await request('/wishlist');
  assert.equal(guest.status, 401);
  assert.equal(
    (await request('/wishlist', { headers: admin.read })).status,
    403,
  );
  assert.equal(
    (await request(productPath, { method: 'PUT', headers: customer.read }))
      .status,
    403,
  );
  assert.equal(
    (
      await request('/wishlist/' + hiddenProductId, {
        method: 'PUT',
        headers: customer.write,
      })
    ).status,
    404,
  );

  const saves = await Promise.all([
    request(productPath, { method: 'PUT', headers: customer.write }),
    request(productPath, { method: 'PUT', headers: customer.write }),
  ]);
  for (const response of saves)
    assert.deepEqual(await expectStatus(response, 200), { saved: true });

  const nextSession = await login('customer-m406@example.test');
  assert.deepEqual(
    await expectStatus(
      await request(productPath, { headers: nextSession.read }),
      200,
    ),
    { saved: true },
  );
  const page = await expectStatus(
    await request('/wishlist?pageSize=1', { headers: nextSession.read }),
    200,
  );
  assert.deepEqual(
    page.items.map(({ id }) => id),
    [publicProductId],
  );
  assert.equal(page.total, 1);

  const otherEmail = 'another-shopper@example.test';
  await expectStatus(
    await request('/auth/register', {
      method: 'POST',
      json: { email: otherEmail, password },
    }),
    201,
  );
  const other = await login(otherEmail);
  await expectStatus(
    await request(productPath, { method: 'DELETE', headers: other.write }),
    204,
  );
  assert.equal(
    (
      await expectStatus(
        await request('/wishlist', { headers: other.read }),
        200,
      )
    ).total,
    0,
  );
  assert.equal(
    (
      await expectStatus(
        await request('/wishlist', { headers: customer.read }),
        200,
      )
    ).total,
    1,
  );

  await expectStatus(
    await request('/admin/products/' + publicProductId, {
      method: 'PATCH',
      headers: admin.write,
      json: { status: 'INACTIVE' },
    }),
    200,
  );
  assert.equal(
    (
      await expectStatus(
        await request('/wishlist', { headers: customer.read }),
        200,
      )
    ).total,
    0,
  );
  await expectStatus(
    await request(productPath, {
      method: 'DELETE',
      headers: nextSession.write,
    }),
    204,
  );
  assert.deepEqual(
    await expectStatus(
      await request(productPath, { headers: customer.read }),
      200,
    ),
    { saved: false },
  );
});

test('shopping assistant and reports use current catalog, owned preferences, and delivered COD data', async () => {
  const shopper = await db.user.findUniqueOrThrow({
    where: { email: 'customer-m406@example.test' },
  });
  const makeProduct = async (slug, name, status, price, targetAudience) => {
    const category = await db.category.create({
      data: { name, slug, status: 'ACTIVE' },
    });
    return db.product.create({
      data: {
        name,
        slug,
        status,
        description: 'Áo cotton công sở',
        material: 'Cotton',
        targetAudience,
        sizeGuide:
          'M | Ngực 86–94 cm, Eo 70–78 cm\nL | Ngực 95–101 cm, Eo 79–86 cm',
        categoryId: category.id,
        variants: {
          create: {
            sku: slug,
            status: 'ACTIVE',
            size: 'M',
            color: 'Đen',
            price,
            stockQuantity: 4,
          },
        },
      },
      include: { variants: true },
    });
  };
  const popular = await makeProduct(
    'shopping-popular',
    'Áo cotton đen',
    'ACTIVE',
    '300000.00',
  );
  const favorite = await makeProduct(
    'shopping-favorite',
    'Áo linen đen',
    'ACTIVE',
    '485000.00',
  );
  await makeProduct(
    'shopping-hidden',
    'Áo cotton đen ẩn',
    'INACTIVE',
    '200000.00',
  );

  const shirt = await makeProduct(
    'shopping-shirt',
    'Áo sơ mi đen',
    'ACTIVE',
    '365000.00',
  );

  const previous = await db.order.create({
    data: {
      userId: shopper.id,
      status: 'DELIVERED',
      subtotal: '900000',
      shippingFee: '0',
      total: '900000',
      addressSnapshot: {
        name: 'Khách demo',
        phone: '0900000000',
        addressText: 'Địa chỉ thử nghiệm',
      },
      idempotencyKey: 'shopping-delivered-key',
      requestFingerprint: 'a'.repeat(64),
      items: {
        create: {
          variantId: popular.variants[0].id,
          skuSnapshot: 'shopping-popular',
          nameSnapshot: popular.name,
          sizeSnapshot: 'M',
          colorSnapshot: 'Đen',
          unitPrice: '300000',
          quantity: 3,
          lineTotal: '900000',
        },
      },
      payment: {
        create: {
          method: 'COD',
          status: 'PAID',
          idempotencyKey: 'shopping-delivered-key',
        },
      },
    },
  });

  const suggestions = await expectStatus(
    await request('/shopping/suggestions?q=shopping-pop'),
    200,
  );
  assert.deepEqual(suggestions, [
    { id: popular.id.toString(), name: popular.name },
  ]);
  const ranked = await expectStatus(
    await request('/shopping/best-sellers'),
    200,
  );
  assert.deepEqual(
    ranked.map(({ id }) => id),
    [popular.id.toString()],
  );

  await db.wishlistItem.create({
    data: { productId: favorite.id, userId: shopper.id },
  });
  const personalized = await expectStatus(
    await request('/shopping/for-you', { headers: customer.read }),
    200,
  );
  assert.equal(personalized[0].id, favorite.id.toString());
  assert.equal((await request('/shopping/for-you')).status, 401);

  const chat = await expectStatus(
    await request('/shopping/chat', {
      method: 'POST',
      headers: customer.write,
      json: { message: 'Áo đen dưới 350 nghìn' },
    }),
    200,
  );
  assert.equal(chat.source, 'catalog');
  assert.deepEqual(
    chat.products.map(({ id }) => id),
    [popular.id.toString()],
  );
  assert.equal(
    (
      await request('/shopping/chat', {
        method: 'POST',
        headers: customer.read,
        json: { message: 'Áo cotton' },
      })
    ).status,
    403,
  );

  for (const [message, expected] of [
    ['Áo sơ mi đen dưới 400 nghìn', [shirt.id.toString()]],
    ['Áo sơ mi đen dưới 350 nghìn', []],
    ['Áo sơ mi trắng dưới 400 nghìn', []],
  ]) {
    const answer = await expectStatus(
      await request('/shopping/chat', {
        method: 'POST',
        headers: customer.write,
        json: { message },
      }),
      200,
    );
    assert.deepEqual(
      answer.products.map(({ id }) => id),
      expected,
      message,
    );
  }
  const returnAdvice = await expectStatus(
    await request('/shopping/chat', {
      method: 'POST',
      headers: customer.write,
      json: { message: 'Đổi size thế nào?' },
    }),
    200,
  );
  assert.match(returnAdvice.reply, /Đổi trả sau khi giao/);

  const hoodie = await makeProduct(
    'men-outing-hoodie',
    'Áo hoodie nam',
    'ACTIVE',
    '400000',
    'MEN',
  );
  const jeans = await makeProduct(
    'unisex-outing-jeans',
    'Quần jeans',
    'ACTIVE',
    '250000',
    'UNISEX',
  );
  const skirt = await makeProduct(
    'women-outing-skirt',
    'Váy đi chơi',
    'ACTIVE',
    '150000',
    'WOMEN',
  );
  const assistantCustomer = await login('another-shopper@example.test');
  for (const [message, expected] of [
    ['Gợi ý đồ đi chơi cho nam', [hoodie.id, jeans.id]],
    ['Gợi ý đồ đi chơi cho nam dưới 1 triệu', [hoodie.id, jeans.id]],
    ['Tìm váy cho nam', []],
    ['Tìm váy cho nữ', [skirt.id]],
    ['Gợi ý đồ đi chơi cho nam dưới 200k', []],
  ]) {
    const answer = await expectStatus(
      await request('/shopping/chat', {
        method: 'POST',
        headers: assistantCustomer.write,
        json: { message },
      }),
      200,
    );
    assert.deepEqual(
      answer.products.map(({ id }) => id),
      expected.map(String),
      message,
    );
  }

  const size = await expectStatus(
    await request('/shopping/size', {
      method: 'POST',
      json: { productId: popular.id.toString(), waist: 75, chest: 92 },
    }),
    200,
  );
  assert.deepEqual(size, { sizes: ['M'], checked: ['eo', 'ngực'] });
  const unavailable = await expectStatus(
    await request('/shopping/size', {
      method: 'POST',
      json: { productId: popular.id.toString(), waist: 81, chest: 97 },
    }),
    200,
  );
  assert.deepEqual(unavailable.sizes, []);

  const sales = await expectStatus(
    await request('/admin/reports/sales', { headers: admin.read }),
    200,
  );
  assert.equal(sales.orders, 1);
  assert.equal(sales.delivered, 1);
  assert.equal(sales.sales, '900000.00');
  const productLine = await db.orderItem.findFirstOrThrow({
    where: { orderId: previous.id },
  });
  const review = await db.review.create({
    data: {
      userId: shopper.id,
      productId: popular.id,
      orderItemId: productLine.id,
      rating: 4,
      content: 'Mẫu nhận được phù hợp',
      status: 'VISIBLE',
    },
  });
  const filtered = await expectStatus(
    await request('/products?q=shopping-pop&material=Cotton&minRating=4'),
    200,
  );
  assert.deepEqual(
    filtered.items.map(({ id }) => id),
    [popular.id.toString()],
  );
  assert.equal(
    (
      await expectStatus(
        await request('/products?q=shopping-pop&minRating=5'),
        200,
      )
    ).total,
    0,
  );
  await db.review.update({
    where: { id: review.id },
    data: { status: 'HIDDEN' },
  });
  assert.equal(
    (
      await expectStatus(
        await request('/products?q=shopping-pop&minRating=4'),
        200,
      )
    ).total,
    0,
  );

  const orderPath = '/orders/' + previous.id + '/reorder';
  const another = await login('another-shopper@example.test');
  await expectStatus(
    await request(orderPath, { method: 'POST', headers: another.write }),
    404,
    'NOT_FOUND',
  );
  const reordered = await expectStatus(
    await request(orderPath, { method: 'POST', headers: customer.write }),
    200,
  );
  assert.equal(reordered.items[0].variantId, popular.variants[0].id.toString());
  assert.equal(reordered.items[0].quantity, 3);
  await expectStatus(
    await request(orderPath, { method: 'POST', headers: customer.write }),
    409,
    'OUT_OF_STOCK',
  );
  assert.deepEqual(
    await expectStatus(await request('/cart', { headers: customer.read }), 200),
    reordered,
  );
  const returnPath = '/orders/' + previous.id + '/returns';
  const requestBody = {
    itemId: productLine.id.toString(),
    kind: 'EXCHANGE',
    reason: 'Đổi sang size L',
  };
  await expectStatus(
    await request(returnPath, {
      method: 'POST',
      headers: another.write,
      json: requestBody,
    }),
    404,
    'NOT_FOUND',
  );
  const created = await expectStatus(
    await request(returnPath, {
      method: 'POST',
      headers: customer.write,
      json: requestBody,
    }),
    201,
  );
  assert.equal(created.status, 'REQUESTED');
  assert.equal(
    (
      await request(returnPath, {
        method: 'POST',
        headers: customer.write,
        json: requestBody,
      })
    ).status,
    409,
  );
  const adminReturn = '/admin/returns/' + created.id;
  assert.equal(
    (
      await request(adminReturn, {
        method: 'PATCH',
        headers: customer.write,
        json: { status: 'APPROVED' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(adminReturn, {
        method: 'PATCH',
        headers: admin.write,
        json: { status: 'RECEIVED' },
      })
    ).status,
    409,
  );
  await expectStatus(
    await request(adminReturn, {
      method: 'PATCH',
      headers: admin.write,
      json: { status: 'APPROVED' },
    }),
    200,
  );
  await expectStatus(
    await request(adminReturn, {
      method: 'PATCH',
      headers: admin.write,
      json: { status: 'RECEIVED' },
    }),
    200,
  );
  const owned = await expectStatus(
    await request(returnPath, { headers: customer.read }),
    200,
  );
  assert.equal(owned[0].status, 'RECEIVED');
  const queue = await expectStatus(
    await request('/admin/returns', { headers: admin.read }),
    200,
  );
  assert.equal(queue.items[0].id, created.id);
  assert.equal(
    await db.adminAuditLog.count({
      where: { targetType: 'RETURN_REQUEST', targetId: BigInt(created.id) },
    }),
    2,
  );

  assert.equal(
    (await request('/admin/reports/sales', { headers: customer.read })).status,
    403,
  );
});

test('address removal is scoped to the active customer', async () => {
  const ownerAddress = await expectStatus(
    await request('/me/addresses', {
      method: 'POST',
      headers: customer.write,
      json: {
        name: 'Địa chỉ demo',
        phone: '0900000000',
        addressText: 'Địa chỉ thử nghiệm',
        isDefault: true,
      },
    }),
    201,
  );
  const another = await login('another-shopper@example.test');
  const url = '/me/addresses/' + ownerAddress.id;
  await expectStatus(
    await request(url, { method: 'DELETE', headers: another.write }),
    404,
    'NOT_FOUND',
  );
  await expectStatus(
    await request(url, { method: 'DELETE', headers: customer.write }),
    204,
  );
  const found = await expectStatus(
    await request('/me/addresses', { headers: customer.read }),
    200,
  );
  assert.equal(
    found.some(({ id }) => id === ownerAddress.id),
    false,
  );
});
