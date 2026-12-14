import type { AppRoute } from './AppContext';
import type { ProductAudience } from '../types/api';

const home: AppRoute = { name: 'catalog' };
const adminTabs = {
  'tong-quan': 'report', 'san-pham': 'catalog', 'ton-kho': 'inventory',
  'don-hang': 'orders', 'doi-tra': 'returns', 'danh-gia': 'reviews', 'tai-khoan': 'users',
} as const;
const audienceSlugs = { MEN: 'nam', WOMEN: 'nu', UNISEX: 'nam-va-nu' } as const;
const idPattern = /^[1-9][0-9]*$/;

/** Tạo địa chỉ chia sẻ được, giữ bộ lọc và món đã chọn khi tải lại trang. */
export function routeUrl(route: AppRoute) {
  const query = new URLSearchParams();
  const href = (path: string) => {
    const search = query.toString();
    return search ? path + '?' + search : path;
  };
  switch (route.name) {
    case 'catalog':
      if (route.categoryId) query.set('danh-muc', route.categoryId);
      if (route.season) query.set('mua', route.season === 'summer' ? 'he' : 'dong');
      if (route.query) query.set('q', route.query);
      if (route.audience) query.set('doi-tuong', audienceSlugs[route.audience]);
      if (route.assistantPicks?.length) query.set('goi-y', route.assistantPicks
        .map(({ productId, variantIds }) => productId + ':' + variantIds.join('.')).join(','));
      return href(route.view === 'offers' ? '/ma-giam-gia' : route.view === 'products' ? '/san-pham' : '/');
    case 'product':
      if (route.initialColor) query.set('mau', route.initialColor);
      if (route.initialVariantId) query.set('mau-co', route.initialVariantId);
      return href('/san-pham/' + route.productId);
    case 'checkout':
      if (route.variantIds?.length) query.set('mon', route.variantIds.join(','));
      return href('/thanh-toan');
    case 'order-detail': return '/don-hang/' + route.orderId;
    case 'order-success': return '/don-hang/' + route.order.id;
    case 'admin':
      if (route.query) query.set('q', route.query);
      return href('/quan-tri/' + (Object.entries(adminTabs).find(([, name]) => name === route.tab)?.[0] ?? 'tong-quan'));
    case 'auth': return route.mode === 'register' ? '/dang-ky' : '/dang-nhap';
    case 'tryon':
      if (route.productId) query.set('san-pham', route.productId);
      if (route.variantId) query.set('mau-co', route.variantId);
      if (route.initialColor) query.set('mau', route.initialColor);
      return href('/thu-do');
    case 'live-tryon': return '/thu-do-truc-tiep';
    case 'cart': return '/gio-hang';
    case 'wishlist': return '/yeu-thich';
    case 'orders': return '/don-hang';
    case 'notifications': return '/thong-bao';
    case 'profile': return '/ho-so';
    case 'addresses': return '/dia-chi';
  }
}

/** Đọc một địa chỉ web mà không lấy thông tin tài khoản từ tham số đường dẫn. */
export function routeFromLocation({ pathname, search }: Pick<Location, 'pathname' | 'search'>): AppRoute {
  const [, area, sub, extra] = pathname.replace(/\/+$/, '').split('/');
  const query = new URLSearchParams(search);
  if (extra) return home;
  const id = (key: string) => {
    const value = query.get(key) ?? '';
    return idPattern.test(value) ? value : undefined;
  };
  const color = query.get('mau')?.slice(0, 80) || undefined;
  switch (area) {
    case 'san-pham': {
      if (sub) return idPattern.test(sub) ? { name: 'product', productId: sub, initialColor: color, initialVariantId: id('mau-co') } : home;
      const season = query.get('mua');
      const audience = (Object.keys(audienceSlugs) as ProductAudience[])
        .find((value) => audienceSlugs[value] === query.get('doi-tuong'));
      const picks = new Map<string, string[]>();
      for (const part of (query.get('goi-y') ?? '').split(',').slice(0, 8)) {
        const [productId, variants] = part.split(':');
        const variantIds = [...new Set(variants?.split('.').filter((value) => idPattern.test(value)))];
        if (idPattern.test(productId) && variantIds.length) picks.set(productId, variantIds);
      }
      const assistantPicks = [...picks].map(([productId, variantIds]) => ({ productId, variantIds }));
      return { name: 'catalog', view: 'products', categoryId: id('danh-muc'),
        season: season === 'he' ? 'summer' : season === 'dong' ? 'winter' : undefined,
        query: query.get('q')?.trim().slice(0, 100) || undefined, audience,
        assistantPicks: assistantPicks.length ? assistantPicks : undefined };
    }
    case 'ma-giam-gia': return { name: 'catalog', view: 'offers' };
    case 'gio-hang': return { name: 'cart' };
    case 'thanh-toan': {
      const variantIds = query.get('mon')?.split(',').slice(0, 200).filter((value) => idPattern.test(value));
      return { name: 'checkout', ...(variantIds ? { variantIds: [...new Set(variantIds)] } : {}) };
    }
    case 'yeu-thich': return { name: 'wishlist' };
    case 'don-hang': return sub && idPattern.test(sub) ? { name: 'order-detail', orderId: sub } : { name: 'orders' };
    case 'thong-bao': return { name: 'notifications' };
    case 'ho-so': return { name: 'profile' };
    case 'dia-chi': return { name: 'addresses' };
    case 'dang-nhap': return { name: 'auth', mode: 'login' };
    case 'dang-ky': return { name: 'auth', mode: 'register' };
    case 'thu-do': return { name: 'tryon', productId: id('san-pham'), variantId: id('mau-co'), initialColor: color };
    case 'thu-do-truc-tiep': return { name: 'live-tryon' };
    case 'quan-tri': return { name: 'admin', tab: Object.hasOwn(adminTabs, sub) ? adminTabs[sub as keyof typeof adminTabs] : 'report',
      query: query.get('q')?.trim().slice(0, 100) || undefined };
    default: return home;
  }
}
