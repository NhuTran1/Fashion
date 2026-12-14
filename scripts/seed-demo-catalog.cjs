const { createHash } = require("node:crypto");
const { constants } = require("node:fs");
const {
  copyFile,
  mkdir,
  readFile,
  rename,
  writeFile,
} = require("node:fs/promises");
const { basename, resolve, sep } = require("node:path");
const { PrismaMariaDb } = require("@prisma/adapter-mariadb");
const { PrismaClient } = require("../apps/api/dist/generated/prisma/client");
const {
  validateImageContent,
} = require("../apps/api/dist/catalog/product-image-policy");
const { LocalImageStorage } = require("../apps/api/dist/catalog/image-storage");
const catalog = require("../apps/api/fixtures/demo-catalog/catalog.json");

const root = resolve(__dirname, "..");
const fixtureDir = resolve(root, "apps/api/fixtures/demo-catalog/images");
const retiredSlugs = [
  "demo-ao-thun-basic",
  "demo-quan-tay-ghi-ong-suong",
  "demo-quan-jeans-den-ong-rong",
  "demo-quan-cargo-tui-hop",
  "demo-quan-chinos-kaki-ong-dung",
  "demo-ao-dai-cach-tan-do-son-lua-to",
  "demo-ao-dai-lua-ngoc-bich-theu-sen",
  "demo-ao-khoac-chore-twill-wash",
  "demo-quan-tay-xep-ly-doi",
  "demo-ao-cardigan-merino-det-gan",
  "demo-blazer-len-pha-hai-hang-khuy",
  "demo-quan-denim-selvedge-ong-suong",
];

/** Giới hạn dữ liệu demo ở MySQL local và dùng thư mục ảnh riêng khi kiểm thử. */
function openLocalDatabase() {
  const url = new URL(process.env.DATABASE_URL);
  const dev = url.pathname === "/fashioncommerce_dev" && url.port === "3307";
  const test =
    /^\/fashioncommerce_[a-z0-9_]+_test$/.test(url.pathname) &&
    Boolean(url.port) &&
    !["3306", "3307"].includes(url.port) &&
    Boolean(process.env.PRODUCT_IMAGE_DIR);
  if (
    process.env.NODE_ENV === "production" ||
    url.protocol !== "mysql:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    (!dev && !test)
  ) {
    throw new Error(
      "Cần database NAMZIO local ở cổng 3307 hoặc database test và thư mục ảnh riêng.",
    );
  }
  return new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname,
      port: Number(url.port),
      database: url.pathname.slice(1),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      connectionLimit: 1,
    }),
  });
}

/** Chuẩn bị ảnh đã xác thực trước khi cập nhật DB, dùng khóa từ nội dung để chạy lại an toàn. */
async function installImage(file, imageDir) {
  if (file !== basename(file) || !file.endsWith(".jpg"))
    throw new Error(`Tên ảnh sai: ${file}`);
  const source = resolve(fixtureDir, file);
  const bytes = await readFile(source);
  validateImageContent(bytes, "jpg");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const key = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}.jpg`;
  const target = resolve(imageDir, key);
  try {
    await copyFile(source, target, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== "EEXIST" || !(await readFile(target)).equals(bytes))
      throw error;
  }
  return key;
}

/** Gắn một ảnh theo màu, ưu tiên bản ghi hiện có để giữ nguyên URL và chỉnh sửa bằng Admin. */
async function attachImage(tx, productId, color, data) {
  const existing = await tx.productImage.findFirst({
    where: { productId, color },
    orderBy: { id: "asc" },
  });
  return (
    existing ?? tx.productImage.create({ data: { productId, color, ...data } })
  );
}

/** Nạp catalog theo slug và SKU. Chỉ tồn khởi tạo được lấy từ fixture. */
async function seedCatalog(tx, keys) {
  const assets = [];
  for (const [categorySlug, name] of Object.entries(catalog.categories)) {
    await tx.category.upsert({
      where: { slug: categorySlug },
      create: {
        slug: categorySlug,
        name,
        status: "ACTIVE",
      },
      update: {},
    });
  }
  for (const [index, item] of catalog.products.entries()) {
    const category = await tx.category.findUniqueOrThrow({
      where: { slug: item.category },
    });
    const product = await tx.product.upsert({
      where: { slug: item.slug },
      create: {
        slug: item.slug,
        name: item.name,
        description: item.description,
        categoryId: category.id,
        status: "ACTIVE",
      },
      update: {},
    });
    for (const [colorIndex, [color, file]] of item.colors.entries()) {
      const image = await attachImage(tx, product.id, color, {
        storageKey: keys.get(file),
        altText: `${item.name} màu ${color}`,
        sortOrder: colorIndex,
      });
      for (const [sizeIndex, size] of ["S", "M", "L", "XL"].entries()) {
        const sku = `${item.slug.toUpperCase()}-${colorIndex + 1}-${size}`;
        const quantity = (index * 7 + colorIndex * 5 + sizeIndex * 3) % 22;
        const variant = await tx.productVariant.upsert({
          where: { sku },
          create: {
            productId: product.id,
            sku,
            color,
            size,
            price: item.price,
            stockQuantity: quantity,
            status: "ACTIVE",
          },
          update: {},
        });
        if (
          variant.productId === product.id &&
          variant.color === color &&
          variant.status === "ACTIVE" &&
          product.status === "ACTIVE" &&
          category.status === "ACTIVE" &&
          image.storageKey === keys.get(file)
        ) {
          assets.push({
            productId: String(product.id),
            variantId: String(variant.id),
            imageId: String(image.id),
            categorySlug: category.slug,
            category: "tops",
          });
        }
      }
    }
  }
  const linen = await tx.product.findUniqueOrThrow({
    where: { slug: "demo-so-mi-linen-co-tru-poplin" },
    include: { category: true, variants: true },
  });
  const tee = await tx.product.findUniqueOrThrow({
    where: { slug: "demo-ao-thun-heavyweight-260gsm" },
    include: { category: true, variants: true },
  });
  for (const [product, text, color] of [
    [linen, "Sơ mi Linen Cổ Trụ màu trắng ngà", "Trắng"],
    [tee, "Áo thun Heavyweight màu Đen", "Đen"],
  ]) {
    await tx.productImage.updateMany({
      where: { productId: product.id, altText: text, color: null },
      data: { color },
    });
  }
  for (const [product, color, file, placeholder] of [
    [linen, "Xanh Indigo", "linen-indigo.jpg", "Phiên bản Xanh Indigo"],
    [tee, "Xám Đá", "heavyweight-stone.jpg", undefined],
  ]) {
    const storageKey = keys.get(file);
    const altText = `${product.name} màu ${color}`;
    if (placeholder) {
      await tx.productImage.updateMany({
        where: { productId: product.id, altText: placeholder, color: null },
        data: { color, storageKey, altText },
      });
    }
    const image = await attachImage(tx, product.id, color, {
      storageKey,
      altText,
      sortOrder: 1,
    });
    for (const variant of product.variants.filter(
      (row) => row.color === color && row.status === "ACTIVE",
    )) {
      if (
        product.status === "ACTIVE" &&
        product.category.status === "ACTIVE" &&
        image.storageKey === storageKey
      ) {
        assets.push({
          productId: String(product.id),
          variantId: String(variant.id),
          imageId: String(image.id),
          categorySlug: product.category.slug,
          category: "tops",
        });
      }
    }
  }
  const retired = await tx.product.updateMany({
    where: { slug: { in: retiredSlugs }, status: "ACTIVE" },
    data: { status: "INACTIVE" },
  });
  return { assets, retired: retired.count };
}

/** Hợp nhất ảnh demo đã kiểm tra vào allowlist dev hiện có bằng ghi thay thế nguyên tử. */
async function updateTryOnAssets(path, assets) {
  if (!path) return;
  const file = resolve(root, path);
  const directory = resolve(root, "storage/local");
  if (!file.startsWith(directory + sep))
    throw new Error("Danh sách Try-On phải ở storage/local.");
  const stored = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(stored))
    throw new Error("Danh sách ảnh Try-On phải là mảng.");
  const added = new Map(assets.map((asset) => [asset.variantId, asset]));
  const merged = [
    ...stored.filter((asset) => !added.has(asset.variantId)),
    ...assets,
  ];
  const staging = file + `.${process.pid}.tmp`;
  await writeFile(staging, `${JSON.stringify(merged, null, 2)}\n`, {
    flag: "wx",
  });
  await rename(staging, file);
}

/** Chỉ xuất bản catalog sau khi tất cả tệp ảnh được xác nhận. */
async function main() {
  const db = openLocalDatabase();
  try {
    const imageDir = resolve(
      root,
      process.env.PRODUCT_IMAGE_DIR || "storage/local/product-images",
    );
    const files = new Set(
      catalog.products.flatMap((product) =>
        product.colors.map(([, file]) => file),
      ),
    );
    files.add("heavyweight-stone.jpg");
    files.add("linen-indigo.jpg");
    await mkdir(imageDir, { recursive: true });
    const keys = new Map();
    for (const file of files)
      keys.set(file, await installImage(file, imageDir));
    const result = await db.$transaction((tx) => seedCatalog(tx, keys), {
      timeout: 90_000,
    });
    if (process.env.TRYON_FASHN_ASSETS) {
      const storage = new LocalImageStorage();
      for (const key of keys.values()) await storage.read(key);
      await updateTryOnAssets(process.env.TRYON_FASHN_ASSETS, result.assets);
    }
    console.log(
      `Catalog: ${catalog.products.length} mẫu mới, ${files.size} ảnh, ${result.retired} mẫu cũ vừa ẩn.`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
