import { Ionicons } from '@expo/vector-icons';
import { NotificationsScreen, unreadOrders, useOrderNotifications } from '../screens/customer/NotificationsScreen';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { fashionApi } from '../api/client';
import { AdminWorkspaceScreen } from '../screens/admin/AdminWorkspaceScreen';
import { AuthScreen } from '../screens/customer/AuthScreen';
import {
  CartScreen,
  CheckoutScreen,
  OrderSuccessScreen,
} from '../screens/customer/CartCheckoutScreens';
import { CatalogScreen } from '../screens/customer/CatalogScreen';
import { LiveTryOnScreen } from '../screens/customer/LiveTryOnScreen';
import { OrderDetailScreen, OrdersListScreen } from '../screens/customer/OrdersScreens';
import { ProductDetailScreen } from '../screens/customer/ProductDetailScreen';
import { AddressesScreen, ProfileScreen } from '../screens/customer/ProfileAddressesScreens';
import { ShopChatDock } from './ShopChatDock';
import { WishlistScreen } from '../screens/customer/WishlistScreen';
import { TryOnStudioScreen } from '../screens/customer/TryOnStudioScreen';
import { useApp } from '../state/AppContext';
import { routeUrl } from '../state/webRoutes';
import { colors, radius, shadows, spacing, typography } from '../theme/tokens';
import { MockFaultMode } from '../types/api';
import { FadeSlideIn } from './Motion';
import { EditorialButton } from './UiPrimitives';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const FAULT_OPTIONS: Array<{ mode: MockFaultMode; label: string }> = [
  { mode: 'NONE', label: 'Bình thường' },
  { mode: 'INTERNAL_ERROR', label: 'Lỗi 500 kế tiếp' },
  { mode: 'NETWORK_TIMEOUT', label: 'Mất phản hồi (Timeout)' },
  { mode: 'OUT_OF_STOCK', label: 'Hết tồn (409)' },
  { mode: 'SESSION_EXPIRED', label: 'Hết phiên (401)' },
  { mode: 'CSRF_INVALID', label: 'CSRF lỗi (403)' },
];

/**
 * Top-level responsive application shell modeled after Bean Farm's two-tier e-commerce
 * header: brand logo + rounded search + utility pills on tier 1, and category amber button,
 * emerald active navigation pills, and quick-order CTA on tier 2.
 */
export function AppShell(): React.ReactElement {
  const {
    route,
    user,
    cart,
    toast,
    nextFault,
    navigate,
    goBack,
    clearToast,
    armFault,
    resetDemoData,
  } = useApp();
  const { width } = useWindowDimensions();
  const [showQaBar, setShowQaBar] = useState(false);
  const [shopChatOpen, setShopChatOpen] = useState(false);
  const urlQuery = route.name === 'catalog' ? route.query ?? '' : '';
  const [headerQuery, setHeaderQuery] = useState(urlQuery);
  useEffect(() => setHeaderQuery(urlQuery), [urlQuery]);


  const cartCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const isWide = width >= 920;
  const isCompactMobile = width < 768;
  const canUseCart = !user || user.role === 'CUSTOMER';
  const notifications = useOrderNotifications(
    user?.role === 'CUSTOMER' ? user.id : undefined,
    route.name === 'notifications' || route.name === 'order-success' ? route.name : undefined,
  );
  const unread = unreadOrders(notifications);

  // Pop animation whenever cart item count changes.
  const cartScale = useRef(new Animated.Value(1)).current;
  const prevCartCount = useRef(cartCount);
  useEffect(() => {
    if (prevCartCount.current !== cartCount) {
      prevCartCount.current = cartCount;
      Animated.sequence([
        Animated.spring(cartScale, {
          toValue: 1.14,
          friction: 5,
          tension: 240,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(cartScale, {
          toValue: 1,
          friction: 6,
          tension: 200,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();
    }
  }, [cartCount, cartScale]);

  /** Submit header search bar into Catalog Products view. */
  const handleHeaderSearch = () => {
    navigate({ name: 'catalog', view: 'products', query: headerQuery.trim() || undefined });
  };

  /** Quay về trang chủ để thấy các mục cá nhân hóa và xóa tìm kiếm ở đầu trang. */
  const openHome = () => {
    setHeaderQuery('');
    navigate({ name: 'catalog', view: 'home' });
  };

  const routeKey =
    route.name === 'product'
      ? `product-${route.productId}`
      : route.name === 'order-detail'
        ? `order-${route.orderId}`
        : route.name === 'catalog'
          ? `catalog-${routeUrl(route)}`
          : route.name;

  return (
    <SafeAreaView
      style={[
        styles.root,
        Platform.OS === 'android' ? { paddingTop: StatusBar.currentHeight ?? 0 } : null,
      ]}
    >
      {/* Responsive Header: Compact 1-tier on mobile + Full two-tier Bean Farm header on desktop */}
      {route.name !== 'admin' ? <View style={[styles.header, shadows.soft]}>
        <View style={[styles.tierOne, isCompactMobile && styles.tierOneMobile]}>
          <Pressable
            onPress={openHome}
            style={styles.brandBtn}
          >
            <View style={[styles.brandLogoMark, isCompactMobile && styles.brandLogoMarkMobile]}>
              <View style={styles.brandLogoLeaf} />
            </View>
            {!isCompactMobile ? (
              <View>
                <Text style={styles.brandWordmark}>
                  <Text style={{ color: colors.accent }}>NS </Text>
                </Text>
                <Text style={styles.brandTagline}>Chất lượng - Tự nhiên</Text>
              </View>
            ) : null}
          </Pressable>

          {isCompactMobile ? (
            <View style={styles.mobileInlineSearch}>
              <Text style={styles.mobileSearchPrefix}>⌕</Text>
              <TextInput
                value={headerQuery}
                onChangeText={setHeaderQuery}
                onSubmitEditing={handleHeaderSearch}
                placeholder="Tìm áo, quần, váy..."
                placeholderTextColor={colors.muted}
                style={styles.mobileSearchField}
                returnKeyType="search"
                accessibilityLabel="Tìm kiếm sản phẩm"
              />
              {headerQuery ? (
                <Pressable
                  onPress={() => {
                    setHeaderQuery('');
                    navigate({ name: 'catalog', view: 'products' });
                  }}
                  style={styles.mobileSearchClear}
                >
                  <Text style={styles.mobileSearchClearText}>✕</Text>
                </Pressable>
              ) : null}
            </View>
          ) : isWide ? (
            <View style={styles.headerSearchBox}>
              <TextInput
                value={headerQuery}
                onChangeText={setHeaderQuery}
                onSubmitEditing={handleHeaderSearch}
                placeholder="Tìm kiếm áo sơ mi, quần bò, áo khoác..."
                placeholderTextColor={colors.muted}
                style={styles.headerSearchInput}
                returnKeyType="search"
              />
              <Pressable onPress={handleHeaderSearch} style={styles.headerSearchBtn}>
                <Text style={styles.headerSearchIcon}>Tìm</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.utilityRow}>
            {!isCompactMobile ? (
              <>
                {user?.role === 'CUSTOMER' ? (
                  <UtilityPill
                    label="Đơn hàng"
                    active={route.name === 'orders' || route.name === 'order-detail'}
                    onPress={() => navigate({ name: 'orders' })}
                  />
                ) : null}

                <UtilityPill
                  label={user ? user.email.split('@')[0] : 'Tài khoản'}
                  active={
                    route.name === 'auth' || route.name === 'profile' || route.name === 'addresses'
                  }
                  onPress={() =>
                    user ? navigate({ name: 'profile' }) : navigate({ name: 'auth', mode: 'login' })
                  }
                />
              </>
            ) : null}

            {canUseCart ? <Pressable
              accessibilityRole="button"
              accessibilityLabel={unread ? `Thông báo, ${unread} cập nhật chưa xem` : 'Thông báo'}
              style={[styles.notificationButton, route.name === 'notifications' && styles.utilityPillActive]}
              onPress={() => navigate({ name: 'notifications' })}>
              <Ionicons name="notifications-outline" size={19} color={colors.ink} />
              {!isCompactMobile ? <Text style={styles.utilityText}>Thông báo</Text> : null}
              {unread ? <View style={styles.cartCountBadge}><Text style={styles.cartCountText}>{unread}</Text></View> : null}
            </Pressable> : null}
            {canUseCart ? (
              <Animated.View style={{ transform: [{ scale: cartScale }] }}>
                <Pressable
                  onPress={() => navigate({ name: 'cart' })}
                  style={[
                    styles.cartUtilityPill,
                    isCompactMobile && styles.cartUtilityPillMobile,
                    (route.name === 'cart' || route.name === 'checkout') &&
                      styles.utilityPillActive,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Giỏ hàng"
                >
                  <Text style={styles.utilityText}>{isCompactMobile ? '🛍' : 'Giỏ hàng'}</Text>
                  <View style={styles.cartCountBadge}>
                    <Text style={styles.cartCountText}>{cartCount}</Text>
                  </View>
                </Pressable>
              </Animated.View>
            ) : null}

            {fashionApi.isMockMode() ? (
              <Pressable
                onPress={() => setShowQaBar((v) => !v)}
                style={[
                  styles.qaToggle,
                  isCompactMobile && styles.qaToggleMobile,
                  nextFault !== 'NONE' && styles.qaToggleArmed,
                ]}
              >
                <Text style={styles.qaToggleText}>
                  {nextFault !== 'NONE' ? 'QA!' : isCompactMobile ? 'QA' : 'QA Sim'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Tier 2 Desktop/Tablet Bar: Amber Category Pill + Nav Pills + Coral Quick-Buy CTA */}
        {!isCompactMobile ? (
          <View style={styles.tierTwo}>
            <Pressable
              onPress={() => navigate({ name: 'catalog', view: 'products' })}
              style={styles.amberCategoryBtn}
              accessibilityRole="button"
            >
              <Text style={styles.amberCategoryText}>☰ Danh mục sản phẩm</Text>
            </Pressable>

            <View style={styles.navActions}>
              <NavTab
                label="Trang chủ"
                active={route.name === 'catalog' && (route.view ?? 'home') === 'home'}
                onPress={openHome}
              />
              <NavTab
                label="Sản phẩm"
                active={
                  (route.name === 'catalog' && route.view === 'products') ||
                  route.name === 'product'
                }
                onPress={() => navigate({ name: 'catalog', view: 'products' })}
              />
              <NavTab label="Mã giảm giá" active={route.name === 'catalog' && route.view === 'offers'}
                onPress={() => navigate({ name: 'catalog', view: 'offers' })} />
              <NavTab
                label="Thử đồ AI"
                active={route.name === 'tryon' || route.name === 'live-tryon'}
                onPress={() => navigate({ name: 'tryon' })}
              />
              {user?.role === 'CUSTOMER' ? (
                <NavTab
                  label="Địa chỉ"
                  active={route.name === 'addresses'}
                  onPress={() => navigate({ name: 'addresses' })}
                />
              ) : null}
              {!fashionApi.isMockMode() ? <NavTab label="Trợ lý mua sắm" active={shopChatOpen}
                onPress={() => setShopChatOpen(true)} /> : null}
              {user && user.role !== 'CUSTOMER' ? <NavTab
                label="Quản trị"
                active={false}
                onPress={() => navigate({ name: 'admin', tab: user.role === 'ADMIN' && !fashionApi.isMockMode() ? 'report' : 'orders' })}
              /> : null}
              {!user ? (
                <NavTab
                  label="Đăng nhập"
                  active={route.name === 'auth'}
                  onPress={() => navigate({ name: 'auth', mode: 'login' })}
                />
              ) : null}
            </View>

            <Pressable
              onPress={() =>
                user?.role === 'CUSTOMER'
                  ? navigate({ name: cartCount > 0 ? 'cart' : 'catalog' })
                  : navigate({ name: 'auth', mode: 'login' })
              }
              style={styles.quickOrderBtn}
              accessibilityRole="button"
            >
              <Text style={styles.quickOrderText}>Mua hàng nhanh</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Collapsible Mock Fault Simulator */}
        {showQaBar && fashionApi.isMockMode() ? (
          <FadeSlideIn distance={8} duration={220} style={styles.qaPanel}>
            <View style={styles.qaPanelInner}>
              <Text style={styles.qaLabel}>
                Giả lập lỗi backend cho request kế tiếp ({Platform.OS}):
              </Text>
              <View style={styles.qaChips}>
                {FAULT_OPTIONS.map((opt) => (
                  <Pressable
                    key={opt.mode}
                    onPress={() => armFault(opt.mode)}
                    style={[styles.qaChip, nextFault === opt.mode && styles.qaChipActive]}
                  >
                    <Text
                      style={[
                        styles.qaChipText,
                        nextFault === opt.mode && styles.qaChipTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
                <EditorialButton
                  label="Reset dữ liệu mẫu"
                  variant="secondary"
                  compact
                  onPress={resetDemoData}
                />
              </View>
            </View>
          </FadeSlideIn>
        ) : null}
      </View> : null}

      {/* Floating pill toast notification */}
      {toast ? (
        <FadeSlideIn key={toast.id} distance={10} duration={240} style={styles.toastWrap}>
          <View
            style={[
              styles.toast,
              shadows.lifted,
              toast.tone === 'error' && styles.toastError,
              toast.tone === 'success' && styles.toastSuccess,
            ]}
          >
            <Text style={styles.toastText}>{toast.message}</Text>
            <Pressable onPress={clearToast} style={styles.toastDismissBtn}>
              <Text style={styles.toastDismiss}>Đóng</Text>
            </Pressable>
          </View>
        </FadeSlideIn>
      ) : null}

      {/* Active route renderer */}
      <FadeSlideIn key={routeKey} distance={10} duration={260} style={styles.body}>
        {route.name === 'catalog' ? (
          <CatalogScreen
            viewMode={route.view ?? 'home'}
            initialCategoryId={route.categoryId}
            season={route.season}
            initialQuery={route.query}
            initialAudience={route.audience}
            assistantPicks={route.assistantPicks}
            onOpenChat={() => setShopChatOpen(true)}
          />
        ) : null}
        {route.name === 'product' ? (
          <ProductDetailScreen
            productId={route.productId}
            initialColor={route.initialColor}
            initialVariantId={route.initialVariantId}
          />
        ) : null}
        {route.name === 'tryon' ? (
          <TryOnStudioScreen
            key={JSON.stringify(route)}
            initialProductId={route.productId}
            initialVariantId={route.variantId}
            initialColor={route.initialColor}
          />
        ) : null}
        {Platform.OS === 'web' && route.name === 'live-tryon' ? (
          <LiveTryOnScreen onBack={goBack} />
        ) : null}
        {route.name === 'auth' ? <AuthScreen initialMode={route.mode} /> : null}
        {route.name === 'profile' ? <ProfileScreen /> : null}
        {route.name === 'wishlist' ? <WishlistScreen /> : null}
        {route.name === 'addresses' ? <AddressesScreen /> : null}
        {route.name === 'cart' ? <CartScreen /> : null}
        {route.name === 'checkout' ? <CheckoutScreen variantIds={route.variantIds} /> : null}
        {route.name === 'order-success' ? (
          <OrderSuccessScreen order={route.order} replayed={route.replayed} />
        ) : null}
        {route.name === 'notifications' ? <NotificationsScreen {...notifications} /> : null}
        {route.name === 'orders' ? <OrdersListScreen /> : null}
        {route.name === 'order-detail' ? <OrderDetailScreen orderId={route.orderId} /> : null}
        {route.name === 'admin' ? <AdminWorkspaceScreen key={route.tab} initialTab={route.tab} catalogQuery={route.query} /> : null}
      </FadeSlideIn>

      {/* Thumb-friendly Bottom Navigation Bar on Mobile */}
      {isCompactMobile && route.name !== 'admin' ? (
        <View style={[styles.mobileTabBar, shadows.card]}>
          <MobileBottomTab
            glyph="⌂"
            label="Trang chủ"
            active={route.name === 'catalog' && (route.view ?? 'home') === 'home'}
            onPress={openHome}
          />
          <MobileBottomTab
            glyph="▤"
            label="Sản phẩm"
            active={
              (route.name === 'catalog' && route.view === 'products') || route.name === 'product'
            }
            onPress={() => navigate({ name: 'catalog', view: 'products' })}
          />
          {canUseCart ? <MobileBottomTab
            glyph="%"
            label="Mã giảm giá"
            active={route.name === 'catalog' && route.view === 'offers'}
            onPress={() => navigate({ name: 'catalog', view: 'offers' })}
          /> : null}
          <MobileBottomTab
            glyph="☰"
            label={!user || user.role === 'CUSTOMER' ? 'Đơn hàng' : 'Quản trị'}
            active={
              route.name === 'orders' ||
              route.name === 'order-detail' ||
              route.name === 'addresses'
            }
            onPress={() =>
              user
                ? navigate({ name: user.role === 'CUSTOMER' ? 'orders' : 'admin', tab: user.role === 'ADMIN' && !fashionApi.isMockMode() ? 'report' : 'orders' })
                : navigate({ name: 'orders' })
            }
          />
          <MobileBottomTab
            glyph="☺"
            label={user ? 'Hồ sơ' : 'Tài khoản'}
            active={
              route.name === 'auth' || route.name === 'profile' || route.name === 'addresses'
            }
            onPress={() =>
              user ? navigate({ name: 'profile' }) : navigate({ name: 'auth', mode: 'login' })
            }
          />
        </View>
      ) : null}
      {route.name !== 'admin' && !fashionApi.isMockMode() ?
        <ShopChatDock open={shopChatOpen} setOpen={setShopChatOpen} /> : null}
    </SafeAreaView>
  );
}

/** Compact bottom navigation tab for mobile viewports with subtle active emerald tint. */
function MobileBottomTab({
  glyph,
  label,
  active,
  onPress,
}: {
  glyph: string;
  label: string;
  active: boolean;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.mobileTabBtn, active && styles.mobileTabBtnActive]}
      accessibilityRole="tab"
      accessibilityLabel={label}
    >
      <Text style={[styles.mobileTabGlyph, active && styles.mobileTabTextActive]}>{glyph}</Text>
      <Text
        style={[styles.mobileTabLabel, active && styles.mobileTabTextActive]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Outlined utility pill button in header tier 1. */
function UtilityPill({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable onPress={onPress} style={[styles.utilityPill, active && styles.utilityPillActive]}>
      <Text style={[styles.utilityText, active && { color: colors.accent }]}>{label}</Text>
    </Pressable>
  );
}

/** Pill-shaped navigation tab in header tier 2 using solid emerald fill when active. */
function NavTab({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}): React.ReactElement {
  const [hovered, setHovered] = useState(false);

  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[
        styles.navTab,
        hovered && !active && styles.navTabHover,
        active && styles.navTabActive,
      ]}
    >
      <Text style={[styles.navTabText, active && styles.navTabTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    backgroundColor: colors.surfaceGlass,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    zIndex: 20,
    ...(Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(16px)', position: 'sticky', top: 0 } as unknown as ViewStyle)
      : {}),
  },
  tierOne: {
    width: '100%',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  tierOneMobile: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexWrap: 'nowrap',
    gap: spacing.sm,
  },
  brandBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
  },
  brandLogoMark: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 3,
    borderColor: colors.amber,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  brandLogoMarkMobile: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 2.5,
  },
  brandLogoLeaf: {
    width: 14,
    height: 14,
    borderTopLeftRadius: 8,
    borderBottomRightRadius: 8,
    backgroundColor: colors.accent,
  },
  brandWordmark: {
    fontFamily: typography.serif,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  brandWordmarkMobile: {
    fontSize: 17,
  },
  mobileInlineSearch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F2F4F2',
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    height: 36,
    gap: 6,
  },
  mobileSearchPrefix: {
    fontSize: 13,
    color: colors.muted,
    fontWeight: '700',
  },
  mobileSearchField: {
    flex: 1,
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    paddingVertical: 0,
  },
  mobileSearchClear: {
    width: 20,
    height: 20,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E1E5E2',
  },
  mobileSearchClearText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.ink,
  },
  cartUtilityPillMobile: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    gap: 5,
    borderColor: '#E5E8E5',
    backgroundColor: '#F8FAF8',
  },
  qaToggleMobile: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderColor: '#E5E8E5',
  },
  brandTagline: {
    fontFamily: typography.sans,
    fontSize: 11,
    color: colors.ink,
    fontWeight: '600',
  },
  headerSearchBox: {
    flex: 1,
    maxWidth: 480,
    minWidth: 240,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingLeft: spacing.lg,
    paddingRight: 4,
    height: 40,
  },
  headerSearchInput: {
    flex: 1,
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
  },
  headerSearchBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  headerSearchIcon: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  notificationButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, minHeight: 38, borderRadius: radius.md },
  utilityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  utilityPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  utilityPillActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  utilityText: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  cartUtilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  cartCountBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 99,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  cartCountText: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tierTwo: {
    width: '100%',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  amberCategoryBtn: {
    backgroundColor: colors.amber,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  amberCategoryText: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.amberInk,
  },
  navActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  navTab: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  navTabHover: {
    backgroundColor: colors.surfaceAlt,
  },
  navTabActive: {
    backgroundColor: colors.accent,
  },
  navTabText: {
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    fontWeight: '600',
  },
  navTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  quickOrderBtn: {
    backgroundColor: colors.coralRed,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  quickOrderText: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  qaToggle: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSoft,
  },
  qaToggleArmed: {
    borderColor: colors.warning,
    backgroundColor: colors.warningSoft,
  },
  qaToggleText: {
    fontFamily: typography.mono,
    fontSize: 11,
    color: colors.ink,
  },
  qaPanel: {
    backgroundColor: colors.surfaceSoft,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
  qaPanelInner: {
    width: '100%',
    gap: spacing.xs,
  },
  qaLabel: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '600',
    color: colors.muted,
  },
  qaChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  qaChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  qaChipActive: {
    borderColor: colors.warning,
    backgroundColor: colors.warningSoft,
  },
  qaChipText: { fontFamily: typography.sans, fontSize: 12, color: colors.ink },
  qaChipTextActive: { color: colors.warning, fontWeight: '700' },
  toastWrap: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    width: '100%',
  },
  toast: {
    backgroundColor: colors.ink,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  toastError: { backgroundColor: colors.danger },
  toastSuccess: { backgroundColor: colors.success },
  toastText: { fontFamily: typography.sans, fontSize: 13, color: '#FFFFFF', flex: 1 },
  toastDismissBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  toastDismiss: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  body: {
    flex: 1,
  },
  mobileTabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceGlass,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.xs,
    paddingTop: 6,
    paddingBottom: Platform.OS === 'ios' ? 6 : 8,
    gap: 2,
    ...(Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(16px)' } as unknown as ViewStyle)
      : {}),
  },
  mobileTabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 5,
    paddingHorizontal: 4,
    borderRadius: radius.sm,
    gap: 1,
  },
  mobileTabBtnActive: {
    backgroundColor: colors.accentSoft,
  },
  mobileTabGlyph: {
    fontSize: 15,
    color: colors.muted,
    lineHeight: 18,
  },
  mobileTabLabel: {
    fontFamily: typography.sans,
    fontSize: 10,
    fontWeight: '600',
    color: colors.muted,
  },
  mobileTabTextActive: {
    color: colors.accent,
    fontWeight: '800',
  },
});
