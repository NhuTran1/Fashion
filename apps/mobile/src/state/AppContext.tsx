import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { routeFromLocation, routeUrl } from './webRoutes';
import { Platform } from 'react-native';
import { fashionApi } from '../api/client';
import { sessionStore } from '../api/sessionStore';
import { mockServer } from '../mock/mockServer';
import { persistDemoOffers, readDemoOffers, subscribeDemoOffers, type DemoOffer } from '../mock/demoMerchandising';
import {
  ApiClientError,
  Cart,
  Credentials,
  EntityId,
  MockFaultMode,
  Order,
  Product,
  ProductAudience,
  StaffPermission,
  User,
} from '../types/api';

/** Typed application routes supporting both Customer Storefront and Web-first Admin Ops. */
export type AssistantPick = { productId: EntityId; variantIds: EntityId[] };

export type AppRoute =
  | { name: 'catalog'; view?: 'home' | 'products' | 'offers'; categoryId?: EntityId;
      season?: 'summer' | 'winter'; query?: string; audience?: ProductAudience; assistantPicks?: AssistantPick[] }
  | { name: 'product'; productId: EntityId; initialColor?: string; initialVariantId?: EntityId }
  | { name: 'tryon'; productId?: EntityId; variantId?: EntityId; initialColor?: string }
  | { name: 'live-tryon' }
  | { name: 'cart' }
  | { name: 'wishlist' }
  | { name: 'checkout'; variantIds?: EntityId[] }
  | { name: 'order-success'; order: Order; replayed: boolean }
  | { name: 'orders' }
  | { name: 'notifications' }
  | { name: 'order-detail'; orderId: EntityId }
  | { name: 'addresses'; selectMode?: boolean }
  | { name: 'auth'; mode?: 'login' | 'register' }
  | { name: 'profile' }
  | {
      name: 'admin';
      query?: string;
      tab?: 'catalog' | 'inventory' | 'orders' | 'reviews' | 'users' | 'report' | 'returns';
    };

interface ToastBanner {
  id: number;
  tone: 'info' | 'success' | 'error';
  message: string;
}

interface AppContextValue {
  route: AppRoute;
  user: User | null;
  sessionLoading: boolean;
  cart: Cart;
  cartLoading: boolean;
  recentlyViewed: Product[];
  demoOffers: DemoOffer[];
  updateDemoOffer: (sku: string, offer?: DemoOffer) => void;
  rememberViewed: (product: Product) => void;
  reviewedOrderItems: Record<EntityId, boolean>;
  toast: ToastBanner | null;
  nextFault: MockFaultMode;
  navigate: (next: AppRoute) => void;
  goBack: () => void;
  showToast: (tone: ToastBanner['tone'], message: string) => void;
  clearToast: () => void;
  login: (credentials: Credentials) => Promise<User>;
  register: (credentials: Credentials) => Promise<User>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<User | null>;
  refreshCart: () => Promise<void>;
  markOrderItemReviewed: (orderItemId: EntityId) => void;
  handleApiError: (error: unknown, fallbackMessage?: string) => string;
  armFault: (mode: MockFaultMode) => void;
  resetDemoData: () => void;
  hasStaffPermission: (perm: StaffPermission) => boolean;
}

const ERROR_LABELS: Record<string, string> = {
  VALIDATION_ERROR: 'Vui lòng kiểm tra lại thông tin đã nhập.',
  INVALID_CREDENTIALS: 'Địa chỉ thư điện tử hoặc mật khẩu chưa đúng.',
  FORBIDDEN: 'Tài khoản của bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy nội dung này.',
  OUT_OF_STOCK: 'Món bạn chọn đã hết hàng hoặc không đủ số lượng.',
  CART_CHANGED: 'Giỏ hàng đã thay đổi. Vui lòng kiểm tra lại.',
  IDEMPOTENCY_CONFLICT: 'Yêu cầu này đã được dùng cho đơn khác. Hãy kiểm tra lịch sử đơn hàng.',
  INVALID_ORDER_STATE: 'Trạng thái hiện tại của đơn chưa cho phép thao tác này.',
  REVIEW_ALREADY_EXISTS: 'Bạn đã đánh giá món này.',
  REVIEW_NOT_ELIGIBLE: 'Bạn có thể đánh giá món này sau khi đơn đã giao.',
  RATE_LIMITED: 'Bạn đã thao tác nhiều lần. Vui lòng chờ một lúc rồi thử lại.',
};

const AppContext = createContext<AppContextValue | null>(null);

/** Provide global auth session, cart state, navigation stack, and error handling across screens. */
export function AppProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [history, setHistory] = useState<AppRoute[]>(() => [
    Platform.OS === 'web' && typeof window !== 'undefined' ? routeFromLocation(window.location) : { name: 'catalog' },
  ]);
  const [pendingRoute, setPendingRoute] = useState<AppRoute | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [sessionLoading, setSessionLoading] = useState<boolean>(true);
  const [cart, setCart] = useState<Cart>({ items: [], subtotal: '0.00' });
  const [cartLoading, setCartLoading] = useState<boolean>(false);
  const [reviewedOrderItems, setReviewedOrderItems] = useState<Record<EntityId, boolean>>({});
  const [toast, setToast] = useState<ToastBanner | null>(null);
  const [nextFault, setNextFaultState] = useState<MockFaultMode>('NONE');

  const route = history[history.length - 1];
  const browsingOwner = user?.id ?? 'guest';
  const mockOffers = fashionApi.isMockMode();
  const [demoOffers, setDemoOffers] = useState(() => mockOffers ? readDemoOffers() : []);
  useEffect(() => {
    if (mockOffers) return;
    let active = true;
    const load = () => void fashionApi.listOffers(user?.role === 'ADMIN').then((offers) => {
      if (active) setDemoOffers(offers);
    }).catch(() => undefined);
    load();
    return () => { active = false; };
  }, [mockOffers, route.name, route.name === 'catalog' ? route.view : undefined, user?.role]);
  useEffect(() => { if (mockOffers) persistDemoOffers(demoOffers); }, [demoOffers, mockOffers]);
  useEffect(() => mockOffers && Platform.OS === "web" ? subscribeDemoOffers(setDemoOffers) : undefined, [mockOffers]);

  /** Cập nhật khuyến mãi mẫu từ màn hình quản trị. */
  const updateDemoOffer = useCallback((sku: string, offer?: DemoOffer) => {
    if (user?.role !== 'ADMIN') return;
    setDemoOffers((previous) => {
      const remaining = previous.filter((item) => item.sku !== sku);
      return offer ? [offer, ...remaining] : remaining;
    });
  }, [user?.role]);

  const [browsing, setBrowsing] = useState<{ owner: EntityId; items: Product[] }>();
  const recentlyViewed = browsing?.owner === browsingOwner ? browsing.items : [];

  /** Ghi các món đã mở trong phiên, tách khỏi phiên của khách khác. */
  const rememberViewed = useCallback((product: Product) => {
    setBrowsing((previous) => {
      const items = previous?.owner === browsingOwner ? previous.items : [];
      return { owner: browsingOwner, items: [product, ...items.filter(({ id }) => id !== product.id)].slice(0, 4) };
    });
  }, [browsingOwner]);

  /** Display a transient notification banner to the user. */
  const showToast = useCallback((tone: ToastBanner['tone'], message: string) => {
    setToast({ id: Date.now(), tone, message });
  }, []);

  /** Dismiss the active notification banner. */
  const clearToast = useCallback(() => {
    setToast(null);
  }, []);

  const web = Platform.OS === 'web' && typeof window !== 'undefined';
  useEffect(() => {
    if (!web) return;
    const onPop = () => setHistory([routeFromLocation(window.location)]);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [web]);

  /** Điều hướng theo địa chỉ trên web và theo ngăn xếp trong ứng dụng. */
  const navigate = useCallback((next: AppRoute) => {
    if (web) {
      const url = routeUrl(next);
      if (url !== window.location.pathname + window.location.search) {
        const depth = Number(window.history.state?.nsDepth) || 0;
        window.history.pushState({ nsDepth: depth + 1 }, '', url);
      }
      setHistory([next]);
      return;
    }
    setHistory((prev) => JSON.stringify(prev[prev.length - 1]) === JSON.stringify(next) ? prev : [...prev, next]);
  }, [web]);

  /** Quay lại mục đã mở trước đó hoặc về trang chủ khi truy cập bằng liên kết trực tiếp. */
  const goBack = useCallback(() => {
    if (web) {
      if (window.history.state?.nsDepth > 0) window.history.back();
      else navigate({ name: 'catalog' });
      return;
    }
    setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : [{ name: 'catalog' }]));
  }, [navigate, web]);

  /** Đặt lại địa chỉ khi đăng xuất hoặc đặt lại phiên kiểm thử. */
  const resetRoute = useCallback(() => {
    if (web) window.history.replaceState({ nsDepth: 0 }, '', '/');
    setHistory([{ name: 'catalog' }]);
  }, [web]);

  /** Refresh authenticated Customer's cart from the API. */
  const refreshCart = useCallback(async () => {
    setCartLoading(true);
    try {
      const nextCart = await fashionApi.getCart();
      setCart(nextCart);
    } catch {
      setCart({ items: [], subtotal: '0.00' });
    } finally {
      setCartLoading(false);
    }
  }, []);

  /** Verify existing session on startup and hydrate user + cart if logged in. */
  const refreshSession = useCallback(async (): Promise<User | null> => {
    setSessionLoading(true);
    try {
      const token = await sessionStore.getToken();
      if (!token && fashionApi.isMockMode()) {
        setUser(null);
        setCart({ items: [], subtotal: '0.00' });
        return null;
      }
      const me = await fashionApi.getMe();
      if (Platform.OS === 'web') {
        await fashionApi.readWebCsrf();
      }
      setUser(me);
      if (me.role === 'CUSTOMER') {
        const nextCart = await fashionApi.getCart();
        setCart(nextCart);
      } else {
        setCart({ items: [], subtotal: '0.00' });
      }
      return me;
    } catch {
      await sessionStore.clear();
      setUser(null);
      setCart({ items: [], subtotal: '0.00' });
      return null;
    } finally {
      setSessionLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  /**
   * Handle API errors consistently according to ADR-0003 & M1-09/M1-10:
   * - 401 clears local session and redirects to Login while preserving destination.
   * - CSRF_INVALID triggers automatic token re-read notice on Web.
   */
  const handleApiError = useCallback(
    (error: unknown, fallbackMessage = 'Không thể hoàn thành thao tác.'): string => {
      setNextFaultState(mockServer.getNextFault());
      if (error instanceof ApiClientError) {
        if (error.status === 401) {
          void sessionStore.clear();
          setUser(null);
          setCart({ items: [], subtotal: '0.00' });
          setPendingRoute(route.name === 'auth' ? null : route);
          navigate({ name: 'auth', mode: 'login' });
          return 'Vui lòng đăng nhập để tiếp tục.';
        } else if (error.code === 'CSRF_INVALID' && Platform.OS === 'web') {
          void fashionApi.readWebCsrf().catch(() => undefined);
          return 'Xác thực đã hết hạn. Vui lòng thử lại thao tác.';
        }
        const localized = /[à-ỹ]/iu.test(error.message);
        return localized ? error.message : ERROR_LABELS[error.code] ?? fallbackMessage;
      }
      return fallbackMessage;
    },
    [navigate, route],
  );

  /** Log in with credentials and redirect to preserved destination or role workspace. */
  const login = useCallback(
    async (credentials: Credentials): Promise<User> => {
      const loggedUser = await fashionApi.login(credentials);
      setUser(loggedUser);
      if (loggedUser.role === 'CUSTOMER') {
        await refreshCart();
      } else {
        setCart({ items: [], subtotal: '0.00' });
      }
      if (pendingRoute) {
        const dest = pendingRoute;
        setPendingRoute(null);
        navigate(dest);
      } else if (loggedUser.role === 'ADMIN' || loggedUser.role === 'STAFF') {
        navigate({ name: 'admin', tab: loggedUser.role === 'ADMIN' && !fashionApi.isMockMode() ? 'report' : 'orders' });
      } else {
        navigate({ name: 'catalog' });
      }
      showToast('success', `Đã đăng nhập: ${loggedUser.email}`);
      return loggedUser;
    },
    [navigate, pendingRoute, refreshCart, showToast],
  );

  /** Register a new public Customer account (does not auto-login per OpenAPI spec). */
  const register = useCallback(async (credentials: Credentials): Promise<User> => {
    const created = await fashionApi.registerCustomer(credentials);
    return created;
  }, []);

  /** Log out current account and return safely to public catalog. */
  const logout = useCallback(async () => {
    await fashionApi.logout();
    setUser(null);
    setCart({ items: [], subtotal: '0.00' });
    setReviewedOrderItems({});
    resetRoute();
    showToast('info', 'Đã đăng xuất khỏi phiên làm việc.');
  }, [resetRoute, showToast]);

  /** Remember an orderItemId reviewed during the active session (per M1-09 contract limit). */
  const markOrderItemReviewed = useCallback((orderItemId: EntityId) => {
    setReviewedOrderItems((prev) => ({ ...prev, [orderItemId]: true }));
  }, []);

  /** Arm a one-shot simulated backend fault for UI resilience testing. */
  const armFault = useCallback(
    (mode: MockFaultMode) => {
      mockServer.setNextFault(mode);
      setNextFaultState(mode);
      showToast(
        'info',
        mode === 'NONE'
          ? 'Đã tắt giả lập lỗi API.'
          : `Đã gài lỗi "${mode}" cho request kế tiếp.`,
      );
    },
    [showToast],
  );

  /** Reset mock backend seed database and sign out to start a clean demo run. */
  const resetDemoData = useCallback(() => {
    mockServer.reset();
    void sessionStore.clear();
    setUser(null);
    setCart({ items: [], subtotal: '0.00' });
    setReviewedOrderItems({});
    setNextFaultState('NONE');
    resetRoute();
    showToast('success', 'Đã khôi phục dữ liệu mẫu ban đầu.');
  }, [resetRoute, showToast]);

  /** Check whether active user (Admin or Staff) holds a specific operational permission. */
  const hasStaffPermission = useCallback(
    (perm: StaffPermission): boolean => {
      if (!user) return false;
      if (user.role === 'ADMIN') return true;
      if (user.role === 'STAFF') return Boolean(user.permissions?.includes(perm));
      return false;
    },
    [user],
  );

  return (
    <AppContext.Provider
      value={{
        route,
        user,
        sessionLoading,
        cart,
        cartLoading,
        reviewedOrderItems,
        recentlyViewed,
        demoOffers,
        updateDemoOffer,
        rememberViewed,
        toast,
        nextFault,
        navigate,
        goBack,
        showToast,
        clearToast,
        login,
        register,
        logout,
        refreshSession,
        refreshCart,
        markOrderItemReviewed,
        handleApiError,
        armFault,
        resetDemoData,
        hasStaffPermission,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

/** Hook for accessing AppContext safely inside screen and UI components. */
export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
