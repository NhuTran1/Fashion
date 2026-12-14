import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const categories = {
  'ao-thun-polo': 'Áo thun & polo',
  'ao-so-mi': 'Áo sơ mi',
  'ao-khoac-ao-len': 'Áo khoác & áo len',
  'quan-jeans-quan-dai': 'Quần jeans & quần dài',
  'vay-va-dam': 'Váy & đầm',
};

// Model slug, title, category, color, audience, material, price and catalog description.
const garments = [
  ['white-crew-neck-t-shirt', 'Áo Thun Cổ Tròn Trắng', 'ao-thun-polo', 'Trắng', 'UNISEX', 'Cotton', 189000, 'Áo thun tay ngắn cổ tròn, phù hợp mặc hằng ngày và phối với jeans.'],
  ['oversized-t-shirt', 'Áo Thun Oversize Trắng', 'ao-thun-polo', 'Trắng', 'UNISEX', 'Cotton', 229000, 'Dáng rộng và tay rơi, dễ phối với quần ống rộng hoặc quần short.'],
  ['white-polo-shirt', 'Áo Polo Trắng Cổ Bẻ', 'ao-thun-polo', 'Trắng', 'MEN', 'Cotton', 279000, 'Áo tay ngắn cổ bẻ, phối với quần chino khi đi làm hoặc đi chơi.'],
  ['v-neck-t-shirt', 'Áo Thun Cổ V Xanh Lam', 'ao-thun-polo', 'Xanh Lam', 'MEN', 'Cotton', 219000, 'Áo thun cổ chữ V màu xanh lam, dáng gọn.'],
  ['long-sleeve-t-shirt', 'Áo Thun Dài Tay Trắng', 'ao-thun-polo', 'Trắng', 'UNISEX', 'Cotton', 259000, 'Áo thun dài tay cổ tròn, có thể mặc riêng hoặc mặc trong áo khoác.'],
  ['white-dress-shirt', 'Áo Sơ Mi Trắng Dài Tay', 'ao-so-mi', 'Trắng', 'MEN', 'Cotton', 349000, 'Áo sơ mi dài tay cổ nhọn, phù hợp phối đồ công sở.'],
  ['black-dress-shirt', 'Áo Sơ Mi Đen Dáng Gọn', 'ao-so-mi', 'Đen', 'MEN', 'Cotton', 379000, 'Áo sơ mi cổ cài khuy với tay dài, phù hợp công sở và đi tối.'],
  ['plaid-flannel-shirt', 'Áo Sơ Mi Caro Flannel Đỏ', 'ao-so-mi', 'Đỏ Đen', 'UNISEX', 'Flannel', 389000, 'Họa tiết caro đỏ đen và hai túi ngực, dễ phối lớp khi đi chơi.'],
  ['floral-hawaiian-shirt', 'Áo Sơ Mi Hoa Hawaii', 'ao-so-mi', 'Đa sắc', 'UNISEX', 'Viscose', 329000, 'Áo sơ mi tay ngắn họa tiết hoa, phù hợp đi chơi và đi biển.'],
  ['black-leather-biker-jacket', 'Áo Khoác Biker Đen', 'ao-khoac-ao-len', 'Đen', 'UNISEX', 'Da tổng hợp', 739000, 'Áo khoác dáng ngắn có cổ ve, khóa chéo và đường may nổi.'],
  ['gray-cardigan-sweater', 'Áo Len Cardigan Xám', 'ao-khoac-ao-len', 'Xám', 'UNISEX', 'Len pha', 439000, 'Cardigan dài tay cổ chữ V và hàng khuy trước, dễ phối lớp.'],
  ['red-puffer-jacket', 'Áo Khoác Phao Đỏ', 'ao-khoac-ao-len', 'Đỏ', 'UNISEX', 'Polyester', 659000, 'Áo phao cổ đứng, chần ngang, khóa kéo trước.'],
  ['white-hoodie', 'Áo Hoodie Trắng Dáng Rộng', 'ao-khoac-ao-len', 'Trắng', 'UNISEX', 'Nỉ', 419000, 'Áo có mũ và túi kangaroo, phối được với jeans hay cargo.'],
  ['black-cargo-pants', 'Quần Cargo Túi Hộp Đen', 'quan-jeans-quan-dai', 'Đen', 'MEN', 'Cotton twill', 439000, 'Quần dài túi hộp hai bên, phù hợp trang phục đi chơi.'],
  ['khaki-chino-pants', 'Quần Chino Kaki Be', 'quan-jeans-quan-dai', 'Be', 'MEN', 'Kaki', 459000, 'Quần chino ống đứng, dễ phối với sơ mi hoặc polo.'],
  ['baggy-wide-leg-jeans', 'Quần Jeans Ống Rộng Xanh', 'quan-jeans-quan-dai', 'Xanh Denim', 'UNISEX', 'Denim', 499000, 'Quần jeans dáng rộng với cạp cao, phối cùng áo thun hoặc sơ mi.'],
  ['denim-mini-skirt', 'Chân Váy Denim Cài Khuy', 'vay-va-dam', 'Xanh Denim', 'WOMEN', 'Denim', 349000, 'Chân váy ngắn dáng chữ A và hàng khuy phía trước.'],
  ['little-black-dress', 'Đầm Đen Sát Nách', 'vay-va-dam', 'Đen', 'WOMEN', 'Crepe', 549000, 'Đầm đen liền thân dáng gọn, cổ tròn, dài ngang gối.'],
  ['red-summer-dress', 'Đầm Đỏ Xòe Mùa Hè', 'vay-va-dam', 'Đỏ', 'WOMEN', 'Cotton pha', 489000, 'Đầm liền thân sát nách với chân váy xòe, phù hợp đi chơi.'],
  ['pleated-skirt', 'Chân Váy Xếp Ly Xanh Xám', 'vay-va-dam', 'Xanh Xám', 'WOMEN', 'Polyester', 399000, 'Chân váy xếp ly dáng midi để phối với sơ mi hoặc áo len.'],
];

const views = [
  { folder: 'images', file: 'front.jpg', label: 'Mặt trước' },
  { folder: 'images', file: 'side.jpg', label: 'Góc bên' },
  { folder: 'images', file: 'back.jpg', label: 'Mặt sau' },
  ...Array.from({ length: 8 }, (_, i) => ({
    folder: 'spin',
    file: `${String(i * 45).padStart(3, '0')}.jpg`,
    label: `${i * 45}°`,
  })),
];
const sizes = [['S', 8], ['M', 14], ['L', 9]];
const origin = process.env.AUTH_WEB_ORIGIN;
const port = Number(process.env.APP_PORT ?? 3000);
assert.equal(process.env.DB_NAME, 'fashioncommerce_dev', 'Bộ dữ liệu chỉ dùng cho database dev.');
assert.ok(origin && /^(http:\/\/localhost)(:\d+)?$/.test(origin), 'Cần AUTH_WEB_ORIGIN trên localhost.');
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535 && process.env.SEED_ADMIN_PASSWORD);

// Kiểm tra đủ bộ ảnh của mỗi mẫu trước khi ghi sản phẩm.
const photos = new Map();
const offersOnly = process.argv.includes('--offers-only');
const colorsOnly = process.argv.includes('--colors-only');
for (const [slug] of offersOnly || colorsOnly ? [] : garments) {
  for (const view of views) {
    const path = `${view.folder}/${slug}/${view.file}`;
    const file = await readFile(new URL(`./${path}`, import.meta.url));
    assert.ok(file[0] === 255 && file[1] === 216, 'Tệp JPG không hợp lệ: ' + path);
    photos.set(path, file);
  }
}

const base = `http://127.0.0.1:${port}/api/v1`;
const login = await fetch(base + '/auth/web/login', {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'demo-admin@example.test', password: process.env.SEED_ADMIN_PASSWORD }),
});
assert.equal(login.status, 200, 'Đăng nhập Admin demo thất bại.');
const { csrfToken } = await login.json();
const cookie = login.headers.get('set-cookie').split(';')[0];

async function request(path, method = 'GET', data = undefined) {
  const headers = { Origin: origin, Cookie: cookie };
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken;
  const isForm = data instanceof FormData;
  if (data && !isForm) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, {
    method,
    headers,
    signal: AbortSignal.timeout(15000),
    body: isForm ? data : data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw Error(`${method} ${path}: HTTP ${response.status} ${error.code ?? ''}`);
  }
  return response.status === 204 ? undefined : response.json();
}

/** Bổ sung các ảnh thiếu của cùng một màu mà không sửa ảnh đã tải. */
async function addMissingImages(product, model, color) {
  const path = '/admin/products/' + product.id + '/images';
  const images = await request(path);
  const labels = new Set(images.map(({ altText }) => altText));
  for (const view of views) {
    const altText = `${view.label} | ${color}`;
    if (labels.has(altText)) continue;
    const form = new FormData();
    form.append('altText', altText);
    form.append('file', new Blob([photos.get(`${view.folder}/${model}/${view.file}`)], { type: 'image/jpeg' }), view.file);
    const uploaded = await request(path + '/upload', 'POST', form);
    labels.add(uploaded.altText);
  }
  assert.ok(views.every(({ label }) => labels.has(`${label} | ${color}`)));
  return labels.size - new Set(images.map(({ altText }) => altText)).size;
}

try {
  if (!offersOnly && !colorsOnly) {
    const existingCategories = await request('/admin/categories');
    const categoryIds = new Map();
    for (const [slug, name] of Object.entries(categories)) {
      const row = existingCategories.find((item) => item.slug === slug) ??
        await request('/admin/categories', 'POST', { slug, name, status: 'ACTIVE' });
      assert.equal(row.status, 'ACTIVE', 'Danh mục hiện đang ẩn: ' + name);
      categoryIds.set(slug, row.id);
    }

    const products = new Map();
    for (let page = 1; ; page++) {
      const { items, total } = await request(`/admin/products?page=${page}&pageSize=100`);
      for (const item of items) products.set(item.slug, item);
      if (page * 100 >= total) break;
    }

    for (const [model, name, category, color, targetAudience, material, price, description] of garments) {
      const slug = 'demo-fashion-' + model;
      const previous = products.get(slug);
      if (previous?.status === 'ACTIVE') {
        if (!previous.variants.some((variant) => variant.color === color)) {
          console.log('Bỏ qua màu mẫu đã đổi', previous.id, name);
          continue;
        }
        const added = await addMissingImages(previous, model, color);
        console.log(added ? `Đã thêm ${added} ảnh` : 'Đã đủ ảnh', previous.id, name);
        continue;
      }
      const product = previous ?? await request('/admin/products', 'POST', {
        name, slug, categoryId: categoryIds.get(category), description: description + ' Ảnh minh họa sản phẩm.',
        targetAudience, material, status: 'INACTIVE',
      });
      const path = '/admin/products/' + product.id;
      const variants = await request(path + '/variants');

      for (const [size, quantity] of sizes) {
        const sku = `DF-${model.toUpperCase()}-${size}`;
        const variant = variants.find((item) => item.sku === sku) ??
          await request(path + '/variants', 'POST', { sku, size, color, price: price.toFixed(2), status: 'ACTIVE' });
        if (!variant.stockQuantity) {
          await request(`/admin/inventory/${variant.id}/adjustments`, 'POST',
            { delta: quantity, reason: 'Tồn khởi tạo catalog thời trang demo' });
        }
      }

      await addMissingImages(product, model, color);
      await request(path, 'PATCH', { status: 'ACTIVE' });
      console.log('Đã xuất bản', product.id, name);
    }
  }

  if (!offersOnly) {
    const colorGroups = [
      {
        model: 'baggy-wide-leg-jeans', previousName: 'Quần Jeans Ống Rộng Xanh', name: 'Quần Bò Ống Rộng',
        colors: [['TERRACOTTA', 'Đỏ gạch', 'quan-ong-rong-do-gach.jpg'], ['BLACK', 'Đen', 'quan-ong-rong-den.jpg']],
      },
      {
        model: 'plaid-flannel-shirt', previousName: 'Áo Sơ Mi Caro Flannel Đỏ', name: 'Áo Sơ Mi Ca Rô',
        colors: [['NAVY', 'Xanh đen', 'ao-ca-ro-xanh-den.jpg']],
      },
    ];
    for (const { model, previousName, name, colors } of colorGroups) {
      const slug = 'demo-fashion-' + model;
      const { items } = await request('/admin/products?q=' + encodeURIComponent(slug));
      const product = items.find((item) => item.slug === slug);
      if (!product) continue;
      const path = '/admin/products/' + product.id;
      const photos = await request(path + '/images');
      const variants = await request(path + '/variants');
      for (const [skuColor, color, fileName] of colors) {
        const altText = 'Mặt trước | ' + color;
        if (!photos.some((image) => image.altText === altText)) {
          const photo = await readFile(new URL('./colors/' + fileName, import.meta.url));
          const form = new FormData();
          form.append('altText', altText);
          form.append('file', new Blob([photo], { type: 'image/jpeg' }), fileName);
          await request(path + '/images/upload', 'POST', form);
        }
        for (const [size, quantity] of sizes) {
          const original = variants.find(({ sku }) => sku === `DF-${model.toUpperCase()}-${size}`);
          if (!original) continue;
          const sku = `DF-${model.toUpperCase()}-${skuColor}-${size}`;
          const existing = variants.find((item) => item.sku === sku);
          const variant = existing ?? await request(path + '/variants', 'POST', {
            sku, size, color, price: original.price, status: 'ACTIVE',
          });
          const history = '/admin/inventory/' + variant.id + '/adjustments';
          if (!variant.stockQuantity && (!existing || !(await request(history + '?pageSize=1')).total)) {
            await request(history, 'POST', { delta: quantity, reason: 'Tồn khởi tạo cho màu mẫu ' + color });
          }
        }
        console.log('Đã kiểm tra ảnh và biến thể', color, name);
      }
      if (product.name === previousName) await request(path, 'PATCH', { name });
    }
  }

  if (offersOnly || process.argv.includes('--with-offers')) {
    const examples = new Map([
      ['DF-RED-SUMMER-DRESS-M', ['DAMHE20', 20]],
      ['DF-KHAKI-CHINO-PANTS-M', ['CHINO15', 15]],
      ['DF-GRAY-CARDIGAN-SWEATER-S', ['LEN25', 25]],
      ['DF-WHITE-DRESS-SHIRT-M', ['SOMI10', 10]],
      ['DF-DENIM-MINI-SKIRT-L', ['DENIM15', 15]],
      ['DF-WHITE-HOODIE-M', ['HOODIE15', 15]],
    ]);
    const offers = await request('/admin/offers');
    const usedSkus = new Set(offers.map(({ sku }) => sku));
    const usedCodes = new Set(offers.map(({ code }) => code));
    for (const [sku, [code, percent]] of examples) {
      if (usedSkus.has(sku) || usedCodes.has(code)) continue;
      const { items } = await request('/admin/products?q=' + encodeURIComponent(sku));
      const variant = items.flatMap(({ variants }) => variants).find((item) => item.sku === sku);
      if (variant) {
        await request('/admin/offers/' + variant.id, 'PUT', { code, percent, validDays: 30, maxUses: 100 });
        console.log('Đã tạo mã thử', code, sku);
      }
    }
  }

} finally {
  await request('/auth/logout', 'POST');
}
