
'use strict';

const { createHash } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { dirname, resolve } = require('node:path');
const { PrismaMariaDb } = require('@prisma/adapter-mariadb');
const { PrismaClient } = require('../apps/api/dist/generated/prisma/client');
const { LocalImageStorage } = require('../apps/api/dist/catalog/image-storage');

const root = resolve(__dirname, '..');
const fixtures = [
  { slug: 'white-crew-neck-t-shirt', color: 'Trắng', category: 'tops' },
  { slug: 'oversized-t-shirt', color: 'Trắng', category: 'tops' },
  { slug: 'khaki-chino-pants', color: 'Be', category: 'bottoms' },
];

/** So khớp ảnh mẫu theo nội dung để không gán nhầm ảnh sau khi đổi ID hoặc đổi màu. */
async function buildManifest(client) {
  const storage = new LocalImageStorage();
  const entries = [];
  for (const { slug, color, category } of fixtures) {
    const product = await client.product.findFirst({
      where: { slug: 'demo-fashion-' + slug, status: 'ACTIVE', category: { status: 'ACTIVE' } },
      select: {
        id: true,
        category: { select: { slug: true } },
        variants: { where: { status: 'ACTIVE', color }, select: { id: true, color: true } },
        images: { where: { altText: 'Mặt trước | ' + color }, select: { id: true, storageKey: true } },
      },
    });
    if (!product?.variants.length || !product.images.length) continue;
    const expected = createHash('sha256').update(await readFile(resolve(
      root, 'samples/catalog-demo/images', slug, 'front.jpg',
    ))).digest('hex');
    for (const image of product.images) {
      const stored = await storage.read(image.storageKey).catch((error) => {
        if (error?.getStatus?.() === 404) return undefined;
        throw error;
      });
      if (!stored || createHash('sha256').update(stored.bytes).digest('hex') !== expected) continue;
      for (const variant of product.variants.filter((item) => item.color === color)) {
        entries.push({
          productId: String(product.id), variantId: String(variant.id), imageId: String(image.id),
          categorySlug: product.category.slug, category,
        });
      }
      break;
    }
  }
  return entries;
}

/** Ghi manifest cục bộ từ catalog demo NS trên MySQL của nhánh hiện tại. */
async function main() {
  const output = process.env.TRYON_FASHN_ASSETS;
  if (!output) throw new Error('Cần TRYON_FASHN_ASSETS trong .env.');
  const url = new URL(process.env.DATABASE_URL);
  if (url.protocol !== 'mysql:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Chỉ tạo manifest demo từ MySQL local.');
  }
  const client = new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname === '[::1]' ? '::1' : url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
      connectionLimit: 1,
    }),
  });
  try {
    const entries = await buildManifest(client);
    if (!entries.length) throw new Error('Chưa có ảnh demo NS phù hợp. Hãy nhập catalog demo vào DB nhánh này.');
    const manifest = resolve(root, output);
    await mkdir(dirname(manifest), { recursive: true });
    await writeFile(manifest, JSON.stringify(entries, null, 2) + '\n', { flag: 'wx' });
    console.log('Đã ánh xạ ' + entries.length + ' biến thể demo theo màu và nội dung ảnh.');
  } finally {
    await client.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.code === 'EEXIST' ? 'Manifest hiện có được giữ nguyên.' :
    error.code ? 'Không tạo được manifest (' + error.code + '). Kiểm tra MySQL và migration.' : error.message);
  process.exitCode = 1;
});
