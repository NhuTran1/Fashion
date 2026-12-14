import type { EntityId, SalesReport, Variant } from '../types/api';

export type DemoOffer = { sku: string; code: string; percent: number; productId?: EntityId; variantId?: EntityId; expiresAt?: string; maxUses?: number; uses?: number };
const STORAGE_KEY = 'soi-demo-sku-offers-v1';
const sampleOffers: DemoOffer[] = [
  { sku: 'DF-RED-SUMMER-DRESS-M', code: 'DAMHE20', percent: 20 },
  { sku: 'DF-KHAKI-CHINO-PANTS-M', code: 'CHINO15', percent: 15 },
  { sku: 'DF-GRAY-CARDIGAN-SWEATER-S', code: 'LEN25', percent: 25 },
  { sku: 'DF-WHITE-DRESS-SHIRT-M', code: 'SOMI10', percent: 10 },
  { sku: 'DF-DENIM-MINI-SKIRT-L', code: 'DENIM15', percent: 15 },
  { sku: 'DF-WHITE-HOODIE-M', code: 'HOODIE15', percent: 15 },
];

/** Kiểm tra dữ liệu khuyến mãi mẫu nhập từ form hoặc đọc từ trình duyệt. */
export function isDemoOffer(value: unknown): value is DemoOffer {
  if (typeof value !== 'object' || value === null) return false;
  const offer = value as Partial<DemoOffer>;
  return typeof offer.sku === 'string' && offer.sku.length > 0 && offer.sku.length <= 128 &&
    typeof offer.code === 'string' && /^[A-Z0-9-]{3,24}$/.test(offer.code) &&
    typeof offer.percent === 'number' && Number.isInteger(offer.percent) && offer.percent >= 1 && offer.percent <= 90 &&
    (offer.productId === undefined || (typeof offer.productId === 'string' && /^\d+$/.test(offer.productId)));
}

/** Khôi phục dữ liệu trình diễn trong cùng trình duyệt. */
export function readDemoOffers(): DemoOffer[] {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved !== null && saved !== undefined) {
      const values: unknown = JSON.parse(saved);
      if (Array.isArray(values)) return values.filter(isDemoOffer);
    }
  } catch {
    // Trình duyệt có thể đang chặn lưu cục bộ.
  }
  return sampleOffers;
}

/** Lưu thay đổi demo cục bộ, không tạo giao dịch hay gửi dữ liệu sang API. */
export function persistDemoOffers(offers: DemoOffer[]): void {
  try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(offers)); } catch { /* Dùng state trong phiên. */ }
}

/** Đồng bộ các tab trên cùng trình duyệt khi Admin chỉnh mã mẫu. */
export function subscribeDemoOffers(onChange: (offers: DemoOffer[]) => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) onChange(readDemoOffers());
  };
  globalThis.addEventListener?.('storage', handleStorage);
  return () => globalThis.removeEventListener?.('storage', handleStorage);
}

/** Tính giá minh họa từ giá niêm yết của biến thể cụ thể. */
export function demoOfferPrice(variant: Pick<Variant, 'price'>, offer: DemoOffer): string {
  const price = Number(variant.price);
  return (Math.round(price * (100 - offer.percent)) / 100).toFixed(2);
}

/** Dựng báo cáo mẫu theo ngày, ổn định khi đổi kỳ. Tồn và ảnh lấy từ dữ liệu catalog đang chạy. */
export function demoSalesReport(base: SalesReport): SalesReport {
  const rows = base.rows.map(({ date }) => {
    const day = Math.floor(Date.parse(date + 'T00:00:00Z') / 86_400_000);
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
    const orders = 5 + ((day * 29) % 19) + ([0, 6].includes(weekday) ? 9 : 0);
    const cancelled = day % 4;
    const delivered = Math.floor((orders - cancelled) * 0.79);
    return {
      date, orders, delivered, cancelled, sales: String(delivered * (390000 + (day % 11) * 22000)),
      signIns: orders * 3 + day % 13, newCustomers: 1 + day % 9,
    };
  });
  const orders = rows.reduce((sum, row) => sum + row.orders, 0);
  const delivered = rows.reduce((sum, row) => sum + row.delivered, 0);
  const cancelled = rows.reduce((sum, row) => sum + row.cancelled, 0);
  const active = orders - delivered - cancelled;
  const pending = Math.floor(active * 0.4);
  const confirmed = Math.floor(active * 0.25);
  const packing = Math.floor(active * 0.2);
  const customers = Math.floor(delivered * 0.83);
  const signIns = Math.floor(rows.reduce((sum, row) => sum + row.signIns, 0) * 0.73);
  return {
    ...base, rows, orders, delivered, customers, signIns,
    repeatCustomers: Math.floor(customers * 0.29), repeatSignIns: Math.floor(signIns * 0.37),
    sales: rows.reduce((sum, row) => sum + Number(row.sales), 0).toFixed(2),
    statuses: [
      { status: 'PENDING', count: pending }, { status: 'CONFIRMED', count: confirmed },
      { status: 'PACKING', count: packing }, { status: 'SHIPPING', count: active - pending - confirmed - packing },
      { status: 'DELIVERED', count: delivered }, { status: 'CANCELLED', count: cancelled },
    ],
    top: base.featured.slice(0, 4).map((product, index) => {
      const units = Math.floor(delivered * (0.2 - index * 0.03));
      return { id: product.id, name: product.name, imageUrl: product.imageUrl, units, sales: String(units * (419000 - index * 15000)) };
    }),
  };
}
