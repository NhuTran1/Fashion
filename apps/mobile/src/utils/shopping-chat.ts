import type { AppRoute } from '../state/AppContext';
import type { Product, ProductAudience } from '../types/api';

const destinations = {
  cart: { label: 'Mở giỏ hàng', route: { name: 'cart' } },
  checkout: { label: 'Chọn món trong giỏ', route: { name: 'cart' } },
  orders: { label: 'Xem đơn hàng', route: { name: 'orders' } },
  addresses: { label: 'Mở sổ địa chỉ', route: { name: 'addresses' } },
  tryon: { label: 'Mở phòng thử đồ AI', route: { name: 'tryon' } },
} satisfies Record<string, { label: string; route: AppRoute }>;

export type ShopDestination = keyof typeof destinations;
export const shopDestinations = destinations;

function normalize(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Nhận diện yêu cầu mua hàng hoặc mở các trang có sẵn trong cửa hàng. */
export function shoppingIntent(message: string) {
  const text = normalize(message);
  const address = /\bdia chi\b/.test(text);
  const store = /\b(?:shop|cua hang|kho|diem gui)\b/.test(text);
  if (address && /\bdon hang\b/.test(text)) return { type: 'navigate', destination: 'orders' } as const;
  if (address && store) return { type: 'address', scope: 'store' } as const;
  if (address) {
    if (/\b(?:them|sua|doi|cap nhat|xoa)\b/.test(text)) {
      return { type: 'navigate', destination: 'addresses' } as const;
    }
    return { type: 'address', scope: 'saved' } as const;
  }
  if (/\b(?:toi|minh) (?:dang )?o dau\b|\bvi tri (?:hien tai|cua toi|cua minh)\b/.test(text)) {
    return { type: 'address', scope: 'location' } as const;
  }
  const cartMatch = /^(?:(?:ban |hay |vui long |toi muon |toi can |minh muon |giup toi |giup minh )*)(?:them|bo|cho|dua)(?: giup (?:toi|minh))?(?: (.*?))? (?:vao|vo) gio(?: hang)?(?: |$)/.exec(text);
  const shortAdd = /^(?:them|bo|cho) ((?:mon|mau|san pham) (?:\d+|nay|do|dau|cuoi))$/.exec(text);
  if (cartMatch || shortAdd) return { type: 'add', reference: (cartMatch ?? shortAdd)?.[1] ?? '' } as const;

  if (/^(?:gio(?: hang)?|thanh toan|don hang|dia chi|thu do(?: ai)?)$/.test(text) ||
      /^(?:(?:ban|hay|vui long|toi muon|minh muon) )*(?:mo|xem|vao|den|di|dua|chuyen|toi) /.test(text)) {
    if (/\bgio(?: hang)?\b/.test(text)) return { type: 'navigate', destination: 'cart' } as const;
    if (/\b(?:thanh toan|checkout)\b/.test(text)) return { type: 'navigate', destination: 'checkout' } as const;
    if (/\bdon hang\b/.test(text)) return { type: 'navigate', destination: 'orders' } as const;
    if (/\bdia chi\b/.test(text)) return { type: 'navigate', destination: 'addresses' } as const;
    if (/\b(?:thu do|phong thu)\b/.test(text)) return { type: 'navigate', destination: 'tryon' } as const;
  }
  // Mở bộ sưu tập theo mùa và giữ đối tượng mặc nếu khách nêu rõ.
  const collection = /^(?:(?:ban|hay|vui long|toi muon|minh muon|toi can|minh can|cho toi|cho minh|giup toi|giup minh|hien thi|mua|xem|tim|mo|co) )*(?:(?:cac |nhung |mot so )?(?:san pham|do|quan ao|thoi trang|bo suu tap) )?mua (dong|he)(?: (?:danh cho |cho )?(ca nam va nu|nam va nu|nam gioi|nu gioi|nam|nu|unisex))?(?: (?:nha|nhe|di|khong|duoc khong|voi|a))*$/.exec(text);
  if (collection) {
    const target = collection[2];
    const audience: ProductAudience | undefined =
      target === 'nam' || target === 'nam gioi' ? 'MEN'
        : target === 'nu' || target === 'nu gioi' ? 'WOMEN'
          : target ? 'UNISEX' : undefined;
    return { type: 'collection', season: collection[1] === 'dong' ? 'winter' : 'summer', audience } as const;
  }

  return { type: 'search' } as const;
}

/** Dùng số thứ tự hoặc tên trong kết quả gần nhất, giữ lựa chọn khi câu hỏi còn mơ hồ. */
export function resolveChatItems(reference: string, products: Product[]) {
  const text = reference.trim();
  const byIndex = /(?:^|\b)(?:mon |mau |san pham )?(?:so |thu )?(\d+)(?: |$)/.exec(text);
  if (byIndex && (/^(?:\d+)$/.test(text) || /^(?:mon|mau|san pham) /.test(text))) {
    const product = products[Number(byIndex[1]) - 1];
    return { products: product ? [product] : [], fromHistory: true };
  }
  if (/^(?:mon |mau |san pham )?(?:dau|dau tien|cuoi|cuoi cung)$/.test(text)) {
    return { products: /cuoi/.test(text) ? products.slice(-1) : products.slice(0, 1), fromHistory: true };
  }
  if (!text || /^(?:(?:mon|mau|san pham|ao|quan|vay) )?(?:nay|do|vua goi y)$/.test(text)) {
    return { products, fromHistory: true };
  }
  const named = products.filter((product) => text === normalize(product.name) || text.includes(normalize(product.name)));
  return { products: named, fromHistory: named.length > 0 };
}
