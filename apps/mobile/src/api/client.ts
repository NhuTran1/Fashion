import { Platform } from 'react-native';
import { mockServer } from '../mock/mockServer';
import {
  AccountStatusInput,
  Address,
  AddressInput,
  AddressPatch,
  AdminAuditLog,
  AdminReview,
  ApiClientError,
  ApiErrorPayload,
  CancellationInput,
  Cart,
  CartLine,
  Category,
  CategoryInput,
  CategoryPatch,
  CheckoutInput,
  CheckoutResult,
  Credentials,
  CsrfResponse,
  EntityId,
  ExtractedGarmentResult,
  ExtractTargetMode,
  ImageInput,
  ImagePatch,
  InventoryInput,
  InventoryMovement,
  InventoryMovementHistory,
  ModerationInput,
  Order,
  OrderReturn,
  ReturnKind,
  ReturnStatus,
  OrderStatus,
  OrderTransitionInput,
  Paginated,
  Product,
  ProductImage,
  ProductInput,
  ProductPatch,
  ProductQueryParams,
  QuantityInput,
  Review,
  ReviewInput,
  StaffPermission,
  TryOnAspectRatio,
  TryOnConfig,
  TryOnGarmentType,
  TryOnJob,
  TryOnTempUpload,
  UploadFileInput,
  User,
  Variant,
  VariantInput,
  VariantPatch,
} from '../types/api';
import { createRequestId } from '../utils/format';
import { sessionStore } from './sessionStore';

/**
 * Runtime API configuration.
 * Uses the live API by default. Mock fixtures require an explicit opt-in.
 */
const USE_MOCK =
  process.env.EXPO_PUBLIC_USE_MOCK !== 'false' &&
  process.env.EXPO_PUBLIC_USE_MOCK_API !== 'false' &&
  (process.env.EXPO_PUBLIC_USE_MOCK === 'true' || process.env.EXPO_PUBLIC_USE_MOCK_API === 'true');
/**
 * Normalize localhost <-> 127.0.0.1 on Web so SameSite=Lax dev cookies remain same-site
 * regardless of whether the developer configured 127.0.0.1 or localhost for the API base URL.
 */
function resolveConfiguredApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL || '/api/v1';
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return configured;
  }
  const pageHost = window.location?.hostname;
  if (!pageHost) {
    return configured;
  }
  try {
    const parsed = new URL(configured);
    const isLoopbackPair =
      (pageHost === 'localhost' && parsed.hostname === '127.0.0.1') ||
      (pageHost === '127.0.0.1' && parsed.hostname === 'localhost');
    if (isLoopbackPair) {
      parsed.hostname = pageHost;
      return parsed.toString().replace(/\/$/, '');
    }
  } catch {
    return configured;
  }
  return configured;
}

const API_BASE_URL = resolveConfiguredApiBaseUrl();

/** Extract origin from API_BASE_URL when configured as an absolute URL (e.g. http://127.0.0.1:3000/api/v1). */
function resolveApiOrigin(): string {
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    return '';
  }
}

/** Resolve relative `/api/v1/...` media paths returned by NestJS against the live API origin. */
export function resolveApiMediaUrl(uri?: string): string | undefined {
  if (!uri) return undefined;
  if (uri.startsWith('garment://') || uri.startsWith('http://') || uri.startsWith('https://')) {
    return uri;
  }
  if (uri.startsWith('/')) {
    const origin = resolveApiOrigin();
    return origin ? `${origin}${uri}` : uri;
  }
  return uri;
}

/** Safely parse response JSON so non-JSON proxy error pages never throw raw SyntaxError. */
function parseJsonSafe(text: string): { valid: boolean; value: unknown } {
  if (!text) return { valid: true, value: undefined };
  try {
    return { valid: true, value: JSON.parse(text) as unknown };
  } catch {
    return { valid: false, value: undefined };
  }
}

/** Execute an HTTP request against the real NestJS backend when USE_MOCK is false. */
async function httpRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    includeCsrf?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<{ status: number; data: T }> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers ?? {}),
  };

  if (Platform.OS !== 'web') {
    const token = await sessionStore.getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } else if (options.includeCsrf) {
    const csrf = sessionStore.getCsrfToken();
    if (csrf) {
      headers['X-CSRF-Token'] = csrf;
    }
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    credentials: Platform.OS === 'web' ? 'include' : 'omit',
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (response.status === 204) {
    return { status: 204, data: undefined as T };
  }

  const text = await response.text();
  const { valid, value: parsed } = parseJsonSafe(text);

  if (!response.ok) {
    const errPayload = (parsed as ApiErrorPayload) || {
      code: 'INTERNAL_ERROR',
      message: `HTTP ${response.status}`,
      requestId: createRequestId(),
    };
    throw new ApiClientError(response.status, errPayload);
  }

  if (!valid) {
    throw new ApiClientError(response.status, {
      code: 'INTERNAL_ERROR',
      message: 'Phản hồi từ máy chủ không đúng định dạng JSON.',
      requestId: createRequestId(),
    });
  }

  return { status: response.status, data: parsed as T };
}

/** Execute a multipart/form-data upload request (omits Content-Type so browser/RN attaches boundary). */
async function httpMultipartRequest<T>(
  path: string,
  formData: FormData,
  includeCsrf = true,
  signal?: AbortSignal,
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (Platform.OS !== 'web') {
    const token = await sessionStore.getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } else if (includeCsrf) {
    const csrf = sessionStore.getCsrfToken();
    if (csrf) {
      headers['X-CSRF-Token'] = csrf;
    }
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers,
    credentials: Platform.OS === 'web' ? 'include' : 'omit',
    body: formData,
    signal,
  });

  const text = await response.text();
  const { valid, value: parsed } = parseJsonSafe(text);
  if (!response.ok) {
    const errPayload = (parsed as ApiErrorPayload) || {
      code: 'INTERNAL_ERROR',
      message: `HTTP ${response.status}`,
      requestId: createRequestId(),
    };
    throw new ApiClientError(response.status, errPayload);
  }
  if (!valid) {
    throw new ApiClientError(response.status, {
      code: 'INTERNAL_ERROR',
      message: 'Phản hồi từ máy chủ không đúng định dạng JSON.',
      requestId: createRequestId(),
    });
  }
  return { status: response.status, data: parsed as T };
}

/**
 * Unified Fashion Store API Client matching contracts/openapi.yaml v1.1.0 + AI Try-On seam.
 * Routes calls to the stateful MockFashionServer in mock mode or NestJS REST API in live mode.
 */
export const fashionApi = {
  /** Indicate whether the app is currently operating against the stateful mock server. */
  isMockMode(): boolean {
    return USE_MOCK;
  },

  /** Smoke-check live backend health (`GET /api/v1/health`). */
  async checkHealth(): Promise<{ status: string }> {
    if (USE_MOCK) {
      return { status: 'ok' };
    }
    return (await httpRequest<{ status: string }>('/health')).data;
  },

  /** Register a new public Customer account (operationId: registerCustomer). */
  async registerCustomer(input: Credentials): Promise<User> {
    if (USE_MOCK) {
      return mockServer.registerCustomer(input);
    }
    const res = await httpRequest<User>('/auth/register', { method: 'POST', body: input });
    return res.data;
  },

  /** Authenticate via Web cookie+CSRF or Android opaque Bearer depending on platform. */
  async login(input: Credentials): Promise<User> {
    if (USE_MOCK) {
      if (Platform.OS === 'web') {
        const { sessionToken, payload } = await mockServer.loginWeb(input);
        await sessionStore.saveSession(sessionToken, payload.csrfToken);
        return payload.user;
      }
      const nativeSession = await mockServer.loginAndroid(input);
      await sessionStore.saveSession(nativeSession.token);
      return nativeSession.user;
    }

    if (Platform.OS === 'web') {
      const res = await httpRequest<{ user: User; csrfToken: string }>('/auth/web/login', {
        method: 'POST',
        body: input,
      });
      sessionStore.setCsrfToken(res.data.csrfToken);
      return res.data.user;
    }
    const res = await httpRequest<{ user: User; token: string }>('/auth/login', {
      method: 'POST',
      body: input,
    });
    await sessionStore.saveSession(res.data.token);
    return res.data.user;
  },

  /** Fetch Web CSRF token bound to active cookie session (operationId: readWebCsrf). */
  async readWebCsrf(): Promise<CsrfResponse> {
    if (USE_MOCK) {
      const token = await sessionStore.getToken();
      const res = await mockServer.readWebCsrf(token);
      sessionStore.setCsrfToken(res.csrfToken);
      return res;
    }
    const res = await httpRequest<CsrfResponse>('/auth/csrf');
    sessionStore.setCsrfToken(res.data.csrfToken);
    return res.data;
  },

  /** Revoke current session and clear local credentials (operationId: logout). */
  async logout(): Promise<void> {
    try {
      if (USE_MOCK) {
        const token = await sessionStore.getToken();
        await mockServer.logout(token, sessionStore.getCsrfToken());
      } else {
        await httpRequest<void>('/auth/logout', { method: 'POST', includeCsrf: true });
      }
    } finally {
      await sessionStore.clear();
    }
  },

  /** Get authenticated user profile (operationId: getMe). */
  async getMe(): Promise<User> {
    if (USE_MOCK) {
      return mockServer.getMe(await sessionStore.getToken());
    }
    return (await httpRequest<User>('/me')).data;
  },

  /** Lấy mốc điểm gửi hiển thị trên bản đồ giao hàng. */
  async getStoreLocation(): Promise<import('../types/api').StoreLocation> {
    return (await httpRequest<import('../types/api').StoreLocation>('/me/address-origin')).data;
  },

  /** List Customer addresses (operationId: listAddresses). */
  async listAddresses(): Promise<Address[]> {
    if (USE_MOCK) {
      return mockServer.listAddresses(await sessionStore.getToken());
    }
    return (await httpRequest<Address[]>('/me/addresses')).data;
  },

  /** Create a Customer shipping address (operationId: createAddress). */
  async createAddress(input: AddressInput): Promise<Address> {
    if (USE_MOCK) {
      return mockServer.createAddress(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        input,
      );
    }
    return (
      await httpRequest<Address>('/me/addresses', {
        method: 'POST',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Xóa địa chỉ giao hàng khỏi sổ địa chỉ của phiên hiện tại. */
  async removeAddress(addressId: EntityId): Promise<void> {
    await httpRequest(`/me/addresses/${addressId}`, { method: 'DELETE', includeCsrf: true });
  },

  /** Update an existing Customer shipping address (operationId: updateAddress). */
  async updateAddress(addressId: EntityId, patch: AddressPatch): Promise<Address> {
    if (USE_MOCK) {
      return mockServer.updateAddress(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        addressId,
        patch,
      );
    }
    return (
      await httpRequest<Address>(`/me/addresses/${addressId}`, {
        method: 'PATCH',
        body: patch,
        includeCsrf: true,
      })
    ).data;
  },

  /** List public ACTIVE categories (operationId: listCategories). */
  async listCategories(): Promise<Category[]> {
    if (USE_MOCK) {
      return mockServer.listCategories();
    }
    return (await httpRequest<Category[]>('/categories')).data;
  },

  /** Đọc danh sách mã từ cửa hàng hoặc toàn bộ mã với phiên quản trị. */
  async listOffers(admin = false): Promise<import('../mock/demoMerchandising').DemoOffer[]> {
    return (await httpRequest<import('../mock/demoMerchandising').DemoOffer[]>(admin ? '/admin/offers' : '/offers')).data;
  },

  /** Lưu mã dùng chung cho một biến thể. */
  async saveOffer(id: EntityId, body: { code: string; percent: number; validDays: number; maxUses: number }) {
    return (await httpRequest<import('../mock/demoMerchandising').DemoOffer>(`/admin/offers/${id}`, {
      method: 'PUT', body, includeCsrf: true,
    })).data;
  },

  /** Gỡ mã dùng chung khỏi cửa hàng. */
  async removeOffer(id: EntityId) {
    await httpRequest(`/admin/offers/${id}`, { method: 'DELETE', includeCsrf: true });
  },

  /** List public ACTIVE products with filters and pagination (operationId: listProducts). */
  async listProducts(params: ProductQueryParams = {}): Promise<Paginated<Product>> {
    if (USE_MOCK) {
      return mockServer.listProducts(params);
    }
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.q) qs.set('q', params.q);
    if (params.categoryId) qs.set('categoryId', params.categoryId);
    if (params.audience) qs.set('audience', params.audience);
    if (params.size) qs.set('size', params.size);
    if (params.color) qs.set('color', params.color);
    if (params.minPrice) qs.set('minPrice', params.minPrice);
    if (params.maxPrice) qs.set('maxPrice', params.maxPrice);
    if (params.inStock) qs.set('inStock', 'true');
    if (params.material) qs.set('material', params.material);
    if (params.minRating) qs.set('minRating', String(params.minRating));
    if (params.season) qs.set('season', params.season);
    if (params.sort) qs.set('sort', params.sort);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return (await httpRequest<Paginated<Product>>(`/products${suffix}`)).data;
  },

  /** Lấy các lựa chọn và số lượng theo danh mục đang hiển thị công khai. */
  async getCatalogFacets(): Promise<import('../types/api').CatalogFacets> {
    return (await httpRequest<import('../types/api').CatalogFacets>('/products/facets')).data;
  },

  /** Đọc số liệu demo và tồn kho cho phiên Admin. */
  async getSalesReport(days: 7 | 30 | 90 = 30): Promise<import('../types/api').SalesReport> {
    return (await httpRequest<import('../types/api').SalesReport>( '/admin/reports/sales?days=' + days)).data;
  },

  /** Tìm các sản phẩm gần đúng để hiện gợi ý khi nhập. */
  async suggestProducts(q: string): Promise<Array<{ id: EntityId; name: string }>> {
    return (await httpRequest<Array<{ id: EntityId; name: string }>>(`/shopping/suggestions?q=${encodeURIComponent(q)}`)).data;
  },

  /** Lấy gợi ý dựa trên catalog và lịch sử của tài khoản hiện tại. */
  async listRecommendations(personalized: boolean): Promise<Product[]> {
    return (await httpRequest<Product[]>(`/shopping/${personalized ? 'for-you' : 'best-sellers'}`)).data;
  },

  /** Tư vấn thông qua NestJS để khóa Groq nằm trên máy chủ. */
  async askShoppingAssistant(message: string, context?: string, guest = false): Promise<import('../types/api').ShopAssistantReply> {
    return (await httpRequest<import('../types/api').ShopAssistantReply>(guest ? '/shopping/catalog-chat' : '/shopping/chat', {
      method: 'POST', body: { message, context }, includeCsrf: !guest,
    })).data;
  },

  /** So khớp số đo hướng dẫn với size còn hàng. */
  async checkSize(input: { productId: EntityId; waist?: number; chest?: number; hip?: number }) {
    return (await httpRequest<{ sizes: string[]; checked: string[] }>('/shopping/size', { method: 'POST', body: input })).data;
  },

  /** Lấy một trang danh sách yêu thích của Customer. */
  async listWishlist(page = 1): Promise<Paginated<Product>> {
    return (await httpRequest<Paginated<Product>>(`/wishlist?page=${page}`)).data;
  },

  /** Đọc trạng thái đã lưu của sản phẩm trong tài khoản hiện tại. */
  async getWishlistItem(productId: EntityId): Promise<boolean> {
    return (await httpRequest<{ saved: boolean }>(`/wishlist/${productId}`)).data.saved;
  },

  /** Đặt trạng thái yêu thích trên server cho tài khoản hiện tại. */
  async setWishlistItem(productId: EntityId, saved: boolean): Promise<void> {
    await httpRequest(`/wishlist/${productId}`, {
      method: saved ? 'PUT' : 'DELETE',
      includeCsrf: true,
    });
  },

  /** Get public product detail (operationId: getProduct). */
  async getProduct(productId: EntityId): Promise<Product> {
    if (USE_MOCK) {
      return mockServer.getProduct(productId);
    }
    return (await httpRequest<Product>(`/products/${productId}`)).data;
  },

  /** List public VISIBLE reviews of a product (operationId: listProductReviews). */
  async listProductReviews(
    productId: EntityId,
    page = 1,
    pageSize = 20,
  ): Promise<Paginated<Review>> {
    if (USE_MOCK) {
      return mockServer.listProductReviews(productId, page, pageSize);
    }
    return (
      await httpRequest<Paginated<Review>>(
        `/products/${productId}/reviews?page=${page}&pageSize=${pageSize}`,
      )
    ).data;
  },

  /** Get authenticated Customer's cart (operationId: getCart). */
  async getCart(): Promise<Cart> {
    if (USE_MOCK) {
      return mockServer.getCart(await sessionStore.getToken());
    }
    return (await httpRequest<Cart>('/cart')).data;
  },

  /** Add item quantity to Customer's cart (operationId: addCartItem). */
  async addCartItem(input: CartLine): Promise<Cart> {
    if (USE_MOCK) {
      return mockServer.addCartItem(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        input,
      );
    }
    return (
      await httpRequest<Cart>('/cart/items', { method: 'POST', body: input, includeCsrf: true })
    ).data;
  },

  /** Set absolute quantity on a cart line (operationId: setCartItemQuantity). */
  async setCartItemQuantity(variantId: EntityId, input: QuantityInput): Promise<Cart> {
    if (USE_MOCK) {
      return mockServer.setCartItemQuantity(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        variantId,
        input,
      );
    }
    return (
      await httpRequest<Cart>(`/cart/items/${variantId}`, {
        method: 'PATCH',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Remove item from Customer's cart (operationId: removeCartItem). */
  async removeCartItem(variantId: EntityId): Promise<void> {
    if (USE_MOCK) {
      return mockServer.removeCartItem(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        variantId,
      );
    }
    await httpRequest<void>(`/cart/items/${variantId}`, {
      method: 'DELETE',
      includeCsrf: true,
    });
  },

  /** Execute COD checkout with Idempotency-Key header (operationId: checkoutCod). */
  async checkoutCod(idempotencyKey: string, input: CheckoutInput): Promise<CheckoutResult> {
    if (USE_MOCK) {
      return mockServer.checkoutCod(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        idempotencyKey,
        input,
      );
    }
    const res = await httpRequest<Order>('/orders', {
      method: 'POST',
      body: input,
      headers: { 'Idempotency-Key': idempotencyKey },
      includeCsrf: true,
    });
    return { order: res.data, replayed: res.status === 200 };
  },

  /** Đọc yêu cầu đổi trả của đơn Customer. */
  async listOrderReturns(orderId: EntityId): Promise<OrderReturn[]> {
    return (await httpRequest<OrderReturn[]>(`/orders/${orderId}/returns`)).data;
  },

  /** Gửi yêu cầu đổi trả dòng hàng của đơn đã giao. */
  async requestOrderReturn(orderId: EntityId, input: { itemId: EntityId; kind: ReturnKind; reason: string }): Promise<OrderReturn> {
    return (await httpRequest<OrderReturn>(`/orders/${orderId}/returns`, { method: 'POST', body: input, includeCsrf: true })).data;
  },

  /** Phân trang yêu cầu đổi trả trong Admin. */
  async listAdminReturns(page: number): Promise<Paginated<OrderReturn>> {
    return (await httpRequest<Paginated<OrderReturn>>(`/admin/returns?page=${page}`)).data;
  },

  /** Chuyển trạng thái đổi trả theo bước nghiệp vụ Admin. */
  async updateAdminReturn(id: EntityId, status: Exclude<ReturnStatus, 'REQUESTED'>, note?: string): Promise<OrderReturn> {
    return (await httpRequest<OrderReturn>(`/admin/returns/${id}`, { method: 'PATCH', body: { status, note }, includeCsrf: true })).data;
  },

  /** Thêm lại các biến thể của đơn đã lưu vào giỏ. */
  async reorder(orderId: EntityId, items: Array<{ orderItemId: EntityId; quantity: number }>): Promise<void> {
    await httpRequest(`/orders/${orderId}/reorder`, { method: 'POST', body: { items }, includeCsrf: true });
  },

  /** List Customer's own orders (operationId: listMyOrders). */
  async listMyOrders(page = 1, pageSize = 20): Promise<Paginated<Order>> {
    if (USE_MOCK) {
      return mockServer.listMyOrders(await sessionStore.getToken(), page, pageSize);
    }
    return (await httpRequest<Paginated<Order>>(`/orders/me?page=${page}&pageSize=${pageSize}`))
      .data;
  },

  /** Get detail of an owned order (operationId: getMyOrder). */
  async getMyOrder(orderId: EntityId): Promise<Order> {
    if (USE_MOCK) {
      return mockServer.getMyOrder(await sessionStore.getToken(), orderId);
    }
    return (await httpRequest<Order>(`/orders/${orderId}`)).data;
  },

  /** Customer cancels own PENDING order (operationId: cancelMyOrder). */
  async cancelMyOrder(orderId: EntityId): Promise<Order> {
    if (USE_MOCK) {
      return mockServer.cancelMyOrder(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        orderId,
      );
    }
    return (
      await httpRequest<Order>(`/orders/${orderId}/cancel`, {
        method: 'POST',
        includeCsrf: true,
      })
    ).data;
  },

  /** Create a verified-purchase review (operationId: createReview). */
  async createReview(input: ReviewInput): Promise<Review> {
    if (USE_MOCK) {
      return mockServer.createReview(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        input,
      );
    }
    return (
      await httpRequest<Review>('/reviews', { method: 'POST', body: input, includeCsrf: true })
    ).data;
  },

  /** Admin list all categories (operationId: listAdminCategorys). */
  async listAdminCategories(): Promise<Category[]> {
    if (USE_MOCK) {
      return mockServer.listAdminCategories(await sessionStore.getToken());
    }
    return (await httpRequest<Category[]>('/admin/categories')).data;
  },

  /** Admin create category (operationId: createAdminCategory). */
  async createAdminCategory(input: CategoryInput): Promise<Category> {
    if (USE_MOCK) {
      return mockServer.createAdminCategory(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        input,
      );
    }
    return (
      await httpRequest<Category>('/admin/categories', {
        method: 'POST',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin update category (operationId: updateAdminCategory). */
  async updateAdminCategory(categoryId: EntityId, patch: CategoryPatch): Promise<Category> {
    if (USE_MOCK) {
      return mockServer.updateAdminCategory(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        categoryId,
        patch,
      );
    }
    return (
      await httpRequest<Category>(`/admin/categories/${categoryId}`, {
        method: 'PATCH',
        body: patch,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin remove category (operationId: removeAdminCategory). */
  async removeAdminCategory(categoryId: EntityId): Promise<void> {
    if (USE_MOCK) {
      return mockServer.removeAdminCategory(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        categoryId,
      );
    }
    await httpRequest<void>(`/admin/categories/${categoryId}`, {
      method: 'DELETE',
      includeCsrf: true,
    });
  },

  /** Admin list all products (operationId: listAdminProducts). */
  async listAdminProducts(page = 1, pageSize = 20, filters: import('../types/api').AdminProductFilters = {}): Promise<Paginated<Product>> {
    if (USE_MOCK) {
      return mockServer.listAdminProducts(await sessionStore.getToken(), page, pageSize, filters);
    }
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); });
    return (await httpRequest<Paginated<Product>>('/admin/products?' + params)).data;
  },

  /** Admin create product (operationId: createAdminProduct). */
  async createAdminProduct(input: ProductInput): Promise<Product> {
    if (USE_MOCK) {
      return mockServer.createAdminProduct(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        input,
      );
    }
    return (
      await httpRequest<Product>('/admin/products', {
        method: 'POST',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin/Staff update product (operationId: updateAdminProduct). */
  async updateAdminProduct(productId: EntityId, patch: ProductPatch): Promise<Product> {
    if (USE_MOCK) {
      return mockServer.updateAdminProduct(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
        patch,
      );
    }
    return (
      await httpRequest<Product>(`/admin/products/${productId}`, {
        method: 'PATCH',
        body: patch,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin remove product (operationId: removeAdminProduct). */
  async removeAdminProduct(productId: EntityId): Promise<void> {
    if (USE_MOCK) {
      return mockServer.removeAdminProduct(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
      );
    }
    await httpRequest<void>(`/admin/products/${productId}`, {
      method: 'DELETE',
      includeCsrf: true,
    });
  },

  /** Admin list product variants (operationId: listAdminVariants). */
  async listAdminVariants(productId: EntityId): Promise<Variant[]> {
    if (USE_MOCK) {
      return mockServer.listAdminVariants(await sessionStore.getToken(), productId);
    }
    return (await httpRequest<Variant[]>(`/admin/products/${productId}/variants`)).data;
  },

  /** Admin create product variant (operationId: createAdminVariant). */
  async createAdminVariant(productId: EntityId, input: VariantInput): Promise<Variant> {
    if (USE_MOCK) {
      return mockServer.createAdminVariant(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
        input,
      );
    }
    return (
      await httpRequest<Variant>(`/admin/products/${productId}/variants`, {
        method: 'POST',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin update product variant (operationId: updateAdminVariant). */
  async updateAdminVariant(
    productId: EntityId,
    variantId: EntityId,
    patch: VariantPatch,
  ): Promise<Variant> {
    if (USE_MOCK) {
      return mockServer.updateAdminVariant(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
        variantId,
        patch,
      );
    }
    return (
      await httpRequest<Variant>(`/admin/products/${productId}/variants/${variantId}`, {
        method: 'PATCH',
        body: patch,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin remove product variant (operationId: removeAdminVariant). */
  async removeAdminVariant(productId: EntityId, variantId: EntityId): Promise<void> {
    if (USE_MOCK) {
      return mockServer.removeAdminVariant(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
        variantId,
      );
    }
    await httpRequest<void>(`/admin/products/${productId}/variants/${variantId}`, {
      method: 'DELETE',
      includeCsrf: true,
    });
  },

  /** Admin/Staff list product images (operationId: listAdminImages). */
  async listAdminImages(productId: EntityId): Promise<ProductImage[]> {
    if (USE_MOCK) {
      return mockServer.listAdminImages(await sessionStore.getToken(), productId);
    }
    return (await httpRequest<ProductImage[]>(`/admin/products/${productId}/images`)).data;
  },

  /** Admin/Staff link image storageKey to product (operationId: createAdminImage). */
  async createAdminImage(productId: EntityId, input: ImageInput): Promise<ProductImage> {
    if (USE_MOCK) {
      return mockServer.createAdminImage(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
        input,
      );
    }
    return (
      await httpRequest<ProductImage>(`/admin/products/${productId}/images`, {
        method: 'POST',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin/Staff upload real JPEG/PNG file for product (OpenAPI v1.1.0 uploadAdminImage). */
  async uploadAdminImage(productId: EntityId, file: UploadFileInput, altText?: string): Promise<ProductImage> {
    if (USE_MOCK) {
      throw new ApiClientError(400, {
        code: 'VALIDATION_ERROR',
        message: 'Upload file chỉ dùng ở chế độ Live API; dùng storageKey trong Mock Mode.',
        requestId: createRequestId(),
      });
    }
    const formData = new FormData();
    if (altText?.trim()) formData.append('altText', altText.trim());
    if (file.blob) {
      formData.append('file', file.blob, file.fileName);
    } else if (file.uri) {
      formData.append('file', {
        uri: file.uri,
        name: file.fileName,
        type: file.mimeType,
      } as unknown as Blob);
    }
    return (
      await httpMultipartRequest<ProductImage>(`/admin/products/${productId}/images/upload`, formData)
    ).data;
  },

  /** Admin/Staff update image metadata (operationId: updateAdminImage). */
  async updateAdminImage(
    productId: EntityId,
    imageId: EntityId,
    patch: ImagePatch,
  ): Promise<ProductImage> {
    if (USE_MOCK) {
      return mockServer.updateAdminImage(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
        imageId,
        patch,
      );
    }
    return (
      await httpRequest<ProductImage>(`/admin/products/${productId}/images/${imageId}`, {
        method: 'PATCH',
        body: patch,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin/Staff remove image link (operationId: removeAdminImage). */
  async removeAdminImage(productId: EntityId, imageId: EntityId): Promise<void> {
    if (USE_MOCK) {
      return mockServer.removeAdminImage(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        productId,
        imageId,
      );
    }
    await httpRequest<void>(`/admin/products/${productId}/images/${imageId}`, {
      method: 'DELETE',
      includeCsrf: true,
    });
  },

  /** Admin/Staff adjust variant stock with reason (operationId: adjustInventory). */
  async adjustInventory(variantId: EntityId, input: InventoryInput): Promise<InventoryMovement> {
    if (USE_MOCK) {
      return mockServer.adjustInventory(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        variantId,
        input,
      );
    }
    return (
      await httpRequest<InventoryMovement>(`/admin/inventory/${variantId}/adjustments`, {
        method: 'POST',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin/Staff list inventory movement history (operationId: listInventoryAdjustments). */
  async listInventoryAdjustments(
    variantId: EntityId,
    page = 1,
    pageSize = 20,
  ): Promise<Paginated<InventoryMovementHistory>> {
    if (USE_MOCK) {
      return mockServer.listInventoryAdjustments(
        await sessionStore.getToken(),
        variantId,
        page,
        pageSize,
      );
    }
    return (
      await httpRequest<Paginated<InventoryMovementHistory>>(
        `/admin/inventory/${variantId}/adjustments?page=${page}&pageSize=${pageSize}`,
      )
    ).data;
  },

  /** Admin/Staff list orders (operationId: listAdminOrders). */
  async listAdminOrders(
    page = 1,
    pageSize = 20,
    status?: OrderStatus,
  ): Promise<Paginated<Order>> {
    if (USE_MOCK) {
      return mockServer.listAdminOrders(await sessionStore.getToken(), page, pageSize, status);
    }
    const statusParam = status ? `&status=${status}` : '';
    return (
      await httpRequest<Paginated<Order>>(
        `/admin/orders?page=${page}&pageSize=${pageSize}${statusParam}`,
      )
    ).data;
  },

  /** Admin/Staff get order detail (operationId: getAdminOrder). */
  async getAdminOrder(orderId: EntityId): Promise<Order> {
    if (USE_MOCK) {
      return mockServer.getAdminOrder(await sessionStore.getToken(), orderId);
    }
    return (await httpRequest<Order>(`/admin/orders/${orderId}`)).data;
  },

  /** Admin/Staff advance order status step (operationId: advanceAdminOrder). */
  async advanceAdminOrder(orderId: EntityId, input: OrderTransitionInput): Promise<Order> {
    if (USE_MOCK) {
      return mockServer.advanceAdminOrder(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        orderId,
        input,
      );
    }
    return (
      await httpRequest<Order>(`/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin/Staff confirm delivery and simulated COD collection (operationId: confirmDeliveryAndCod). */
  async confirmDeliveryAndCod(orderId: EntityId): Promise<Order> {
    if (USE_MOCK) {
      return mockServer.confirmDeliveryAndCod(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        orderId,
      );
    }
    return (
      await httpRequest<Order>(`/admin/orders/${orderId}/deliver`, {
        method: 'POST',
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin/Staff cancel order prior to SHIPPING with reason (operationId: cancelAdminOrder). */
  async cancelAdminOrder(orderId: EntityId, input: CancellationInput): Promise<Order> {
    if (USE_MOCK) {
      return mockServer.cancelAdminOrder(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        orderId,
        input,
      );
    }
    return (
      await httpRequest<Order>(`/admin/orders/${orderId}/cancel`, {
        method: 'POST',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin list reviews for moderation (operationId: listAdminReviews). */
  async listAdminReviews(
    page = 1,
    pageSize = 20,
    status?: 'VISIBLE' | 'HIDDEN',
  ): Promise<Paginated<AdminReview>> {
    if (USE_MOCK) {
      return mockServer.listAdminReviews(await sessionStore.getToken(), page, pageSize, status);
    }
    const statusParam = status ? `&status=${status}` : '';
    return (
      await httpRequest<Paginated<AdminReview>>(
        `/admin/reviews?page=${page}&pageSize=${pageSize}${statusParam}`,
      )
    ).data;
  },

  /** Admin toggle review visibility (operationId: moderateReview). */
  async moderateReview(reviewId: EntityId, input: ModerationInput): Promise<AdminReview> {
    if (USE_MOCK) {
      return mockServer.moderateReview(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        reviewId,
        input,
      );
    }
    return (
      await httpRequest<AdminReview>(`/admin/reviews/${reviewId}/visibility`, {
        method: 'PATCH',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** Admin list user accounts (operationId: listAdminUsers). */
  async listAdminUsers(
    page = 1,
    pageSize = 20,
    status?: 'ACTIVE' | 'DISABLED',
  ): Promise<Paginated<User>> {
    if (USE_MOCK) {
      return mockServer.listAdminUsers(await sessionStore.getToken(), page, pageSize, status);
    }
    const statusParam = status ? `&status=${status}` : '';
    return (
      await httpRequest<Paginated<User>>(
        `/admin/users?page=${page}&pageSize=${pageSize}${statusParam}`,
      )
    ).data;
  },

  /** Admin enable or disable an account (operationId: setAccountStatus). */
  async setAccountStatus(userId: EntityId, input: AccountStatusInput): Promise<User> {
    if (USE_MOCK) {
      return mockServer.setAccountStatus(
        await sessionStore.getToken(),
        sessionStore.getCsrfToken(),
        userId,
        input,
      );
    }
    return (
      await httpRequest<User>(`/admin/users/${userId}/status`, {
        method: 'PATCH',
        body: input,
        includeCsrf: true,
      })
    ).data;
  },

  /** MVP B helper: Admin updates Staff operational permissions in mock RBAC preview. */
  async setStaffPermissions(userId: EntityId, permissions: StaffPermission[]): Promise<User> {
    return mockServer.setStaffPermissions(
      await sessionStore.getToken(),
      sessionStore.getCsrfToken(),
      userId,
      permissions,
    );
  },

  /** Read mock AdminAuditLog records for operational traceability. */
  listAuditLogs(): AdminAuditLog[] {
    return USE_MOCK ? mockServer.listAuditLogs() : [];
  },

  /** Query whether server AI Try-On Studio is active (`GET /tryon/config`). */
  async getTryOnConfig(): Promise<TryOnConfig> {
    if (USE_MOCK) {
      return {
        enabled: false,
        provider: 'disabled',
        readiness: 'feature_disabled',
        consentVersion: 'v1',
        imageTtlMinutes: 30,
        supportedRatios: ['3:4', '9:16'],
      };
    }
    return (await httpRequest<TryOnConfig>('/tryon/config')).data;
  },

  /** Tải ảnh người đã được đồng ý xử lý tạm thời lên NestJS. */
  async uploadTryOnPerson(
    file: UploadFileInput, consentAccepted: boolean, handLandmarks?: [number, number][][],
    signal?: AbortSignal,
  ): Promise<TryOnTempUpload> {
    if (USE_MOCK) {
      throw new ApiClientError(503, {
        code: 'TRYON_DISABLED',
        message: 'Chế độ Mock chưa nối Colab GPU. Hãy chạy Live API + COLAB_VTON_URL để sinh ảnh AI thật.',
        requestId: createRequestId(),
      });
    }
    const formData = new FormData();
    formData.append('consent', String(consentAccepted));
    if (consentAccepted && handLandmarks?.length) {
      formData.append('handLandmarks', JSON.stringify(handLandmarks));
    }
    if (file.blob) {
      formData.append('file', file.blob, file.fileName);
    } else if (file.uri) {
      formData.append('file', {
        uri: file.uri,
        name: file.fileName,
        type: file.mimeType,
      } as unknown as Blob);
    }
    return (await httpMultipartRequest<TryOnTempUpload>('/tryon/persons', formData, true, signal)).data;
  },

  /** Tải ảnh bối cảnh tùy chọn cho dịch vụ thử đồ hỗ trợ thay nền. */
  async uploadTryOnBackground(file: UploadFileInput, signal?: AbortSignal): Promise<TryOnTempUpload> {
    if (USE_MOCK) {
      throw new ApiClientError(503, {
        code: 'TRYON_DISABLED',
        message: 'Chế độ Mock chưa nối Colab GPU.',
        requestId: createRequestId(),
      });
    }
    const formData = new FormData();
    if (file.blob) {
      formData.append('file', file.blob, file.fileName);
    } else if (file.uri) {
      formData.append('file', {
        uri: file.uri,
        name: file.fileName,
        type: file.mimeType,
      } as unknown as Blob);
    }
    return (await httpMultipartRequest<TryOnTempUpload>('/tryon/backgrounds', formData, true, signal)).data;
  },

  /** Tạo job Try-On qua NestJS và trả về mã theo dõi. */
  async createTryOnJob(input: {
    personImageKey: string;
    backgroundImageKey?: string;
    productId: EntityId;
    variantId: EntityId;
    garmentType: TryOnGarmentType;
    aspectRatio: TryOnAspectRatio;
    prompt?: string;
  }, signal?: AbortSignal): Promise<TryOnJob> {
    return (
      await httpRequest<TryOnJob>('/tryon/jobs', {
        method: 'POST',
        body: input,
        includeCsrf: true,
        signal,
      })
    ).data;
  },

  /** Đọc trạng thái hiện tại của job Try-On đã biết. */
  async getTryOnJob(jobId: string, signal?: AbortSignal): Promise<TryOnJob> {
    return (await httpRequest<TryOnJob>(`/tryon/jobs/${jobId}`, { signal })).data;
  },


  /** Xóa ảnh gốc cùng các kết quả thử đồ của ảnh đó. */
  async deleteTryOnPerson(key: string): Promise<void> {
    await httpRequest(`/tryon/persons/${encodeURIComponent(key)}`, {
      method: 'DELETE',
      includeCsrf: true,
    });
  },

  /** Xóa một kết quả thử đồ và giữ ảnh gốc cho phiên hiện tại. */
  async deleteTryOnJob(id: string): Promise<void> {
    await httpRequest(`/tryon/jobs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      includeCsrf: true,
    });
  },

  /** Tải ảnh yêu cầu phiên của chủ ảnh hoặc Admin để hiển thị trong giao diện. */
  async loadAuthorizedImageUri(relativeOrFullUrl: string, signal?: AbortSignal): Promise<string> {
    const resolved = resolveApiMediaUrl(relativeOrFullUrl) ?? relativeOrFullUrl;
    if (USE_MOCK || resolved.startsWith('data:') || resolved.startsWith('blob:')) {
      return resolved;
    }
    const headers: Record<string, string> = {};
    if (Platform.OS !== 'web') {
      const token = await sessionStore.getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    const resp = await fetch(resolved, {
      headers,
      signal,
      credentials: Platform.OS === 'web' ? 'include' : 'omit',
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    if (Platform.OS === 'web' && typeof URL !== 'undefined' && URL.createObjectURL) {
      return URL.createObjectURL(blob);
    }
    if (typeof FileReader !== 'undefined') {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Không đọc được ảnh.'));
        };
        reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
        reader.readAsDataURL(blob);
      });
    }
    return resolved;
  },

  /** Admin Studio: Extract Ghost Mannequin garment on clean white background. */
  async extractGarmentGhostMannequin(
    file: UploadFileInput,
    targetMode: ExtractTargetMode,
    prompt?: string,
  ): Promise<ExtractedGarmentResult> {
    if (USE_MOCK) {
      throw new ApiClientError(503, {
        code: 'TRYON_DISABLED',
        message: 'Tách trang phục Ghost Mannequin cần Live API + Colab GPU (BiRefNet/rembg).',
        requestId: createRequestId(),
      });
    }
    const formData = new FormData();
    formData.append('targetMode', targetMode);
    if (prompt?.trim()) {
      formData.append('prompt', prompt.trim());
    }
    if (file.blob) {
      formData.append('file', file.blob, file.fileName);
    } else if (file.uri) {
      formData.append('file', {
        uri: file.uri,
        name: file.fileName,
        type: file.mimeType,
      } as unknown as Blob);
    }
    return (
      await httpMultipartRequest<ExtractedGarmentResult>('/tryon/admin/extract-garment', formData, true)
    ).data;
  },
};
