import { Feather } from '@expo/vector-icons';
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
import { SafeAreaView as InsetSafeAreaView } from 'react-native-safe-area-context';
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
import { TryOnStudioScreen } from '../screens/customer/TryOnStudioScreen';
import { useApp } from '../state/AppContext';
import {
  breakpoints,
  colors,
  iconSize,
  radius,
  shadows,
  spacing,
  typography,
  webFocusRing,
  webOutlineNone,
  webTransition,
} from '../theme/tokens';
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
  const [headerQuery, setHeaderQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [catalogSearchTrigger, setCatalogSearchTrigger] = useState<{
    q: string;
    nonce: number;
  } | null>(null);

  const cartCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const isCompactMobile = width < breakpoints.tablet;
  const isVeryNarrow = width < breakpoints.sm;
  const canUseCart = !user || user.role === 'CUSTOMER';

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
    setCatalogSearchTrigger({ q: headerQuery.trim(), nonce: Date.now() });
    setMobileSearchOpen(false);
    navigate({ name: 'catalog', view: 'products' });
  };

  /** Clear header search input and reset search filter trigger. */
  const handleClearSearch = () => {
    setHeaderQuery('');
    setCatalogSearchTrigger({ q: '', nonce: Date.now() });
  };

  const routeKey =
    route.name === 'product'
      ? `product-${route.productId}`
      : route.name === 'order-detail'
        ? `order-${route.orderId}`
        : route.name === 'catalog'
          ? `catalog-${route.view ?? 'home'}`
          : route.name;
  const androidTryOn = Platform.OS === 'android' && route.name === 'tryon';
  const RootView = Platform.OS === 'android' ? InsetSafeAreaView : SafeAreaView;

  return (
    <RootView
      {...(Platform.OS === 'android' && !androidTryOn ? { edges: [] } : {})}
      style={[
        styles.root,
        Platform.OS === 'android' && !androidTryOn ? { paddingTop: StatusBar.currentHeight ?? 0 } : null,
      ]}
    >
      {/* Responsive Header: Compact on mobile (<768px) + Two-tier balanced header on tablet/desktop */}
      <View style={[styles.header, shadows.soft]}>
        <View style={[styles.tierOne, isCompactMobile && styles.tierOneMobile]}>
          <Pressable
            onPress={() => {
              setHeaderQuery('');
              setMobileSearchOpen(false);
              setCatalogSearchTrigger({ q: '', nonce: Date.now() });
              navigate({ name: 'catalog', view: 'home' });
            }}
            style={styles.brandBtn}
            accessibilityRole="button"
            accessibilityLabel="Trang chủ SỞI Fashion"
          >
            <View style={[styles.brandLogoMark, isCompactMobile && styles.brandLogoMarkMobile]}>
              <View style={styles.brandLogoLeaf} />
            </View>
            {!isVeryNarrow ? (
              <View>
                <Text
                  style={[styles.brandWordmark, isCompactMobile && styles.brandWordmarkMobile]}
                  numberOfLines={1}
                >
                  <Text style={{ color: colors.accent }}>SỞI </Text>
                  <Text style={{ color: colors.amber }}>Fashion</Text>
                </Text>
                {!isCompactMobile ? (
                  <Text style={styles.brandTagline}>Chất lượng - Tự nhiên</Text>
                ) : null}
              </View>
            ) : null}
          </Pressable>

          {!isCompactMobile ? (
            <View
              style={[
                styles.headerSearchBox,
                webTransition,
                searchFocused && styles.headerSearchBoxFocused,
                searchFocused && webFocusRing,
              ]}
            >
              <Feather
                name="search"
                size={iconSize.sm}
                color={searchFocused ? colors.accent : colors.muted}
              />
              <TextInput
                value={headerQuery}
                onChangeText={setHeaderQuery}
                onSubmitEditing={handleHeaderSearch}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                onKeyPress={(e) => {
                  if (e.nativeEvent.key === 'Escape') {
                    setHeaderQuery('');
                    setSearchFocused(false);
                  }
                }}
                placeholder="Tìm kiếm áo sơ mi, quần denim, blazer..."
                placeholderTextColor={colors.muted}
                style={[styles.headerSearchInput, webOutlineNone]}
                returnKeyType="search"
                accessibilityLabel="Tìm kiếm sản phẩm"
              />
              {headerQuery ? (
                <Pressable
                  onPress={handleClearSearch}
                  style={styles.searchClearBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Xóa từ khóa tìm kiếm"
                >
                  <Feather name="x" size={iconSize.xs} color={colors.muted} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={handleHeaderSearch}
                style={[styles.headerSearchBtn, webTransition]}
                accessibilityRole="button"
                accessibilityLabel="Tìm kiếm"
              >
                <Text style={styles.headerSearchBtnText}>Tìm</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={[styles.utilityRow, isCompactMobile && styles.utilityRowMobile]}>
            {isCompactMobile ? (
              <Pressable
                onPress={() => setMobileSearchOpen((v) => !v)}
                style={[
                  styles.mobileIconBtn,
                  mobileSearchOpen && styles.mobileIconBtnActive,
                ]}
                accessibilityRole="button"
                accessibilityLabel={mobileSearchOpen ? 'Đóng tìm kiếm' : 'Mở tìm kiếm'}
              >
                <Feather
                  name={mobileSearchOpen ? 'x' : 'search'}
                  size={iconSize.md}
                  color={mobileSearchOpen ? colors.accent : colors.ink}
                />
              </Pressable>
            ) : null}

            {!isCompactMobile ? (
              <>
                {user?.role === 'CUSTOMER' ? (
                  <UtilityPill
                    icon="package"
                    label="Đơn hàng"
                    active={route.name === 'orders' || route.name === 'order-detail'}
                    onPress={() => navigate({ name: 'orders' })}
                  />
                ) : null}

                <UtilityPill
                  icon="user"
                  label={user ? user.email.split('@')[0] : 'Tài khoản'}
                  active={
                    route.name === 'auth' || route.name === 'profile' || route.name === 'addresses'
                  }
                  onPress={() =>
                    user ? navigate({ name: 'profile' }) : navigate({ name: 'auth', mode: 'login' })
                  }
                />
              </>
            ) : (
              <Pressable
                onPress={() =>
                  user ? navigate({ name: 'profile' }) : navigate({ name: 'auth', mode: 'login' })
                }
                style={[
                  styles.mobileIconBtn,
                  (route.name === 'auth' ||
                    route.name === 'profile' ||
                    route.name === 'addresses') &&
                    styles.mobileIconBtnActive,
                ]}
                accessibilityRole="button"
                accessibilityLabel={user ? `Tài khoản ${user.email}` : 'Đăng nhập tài khoản'}
              >
                <Feather
                  name="user"
                  size={iconSize.md}
                  color={
                    route.name === 'auth' ||
                    route.name === 'profile' ||
                    route.name === 'addresses'
                      ? colors.accent
                      : colors.ink
                  }
                />
              </Pressable>
            )}

            {canUseCart ? (
              <Animated.View style={{ transform: [{ scale: cartScale }] }}>
                <Pressable
                  onPress={() => navigate({ name: 'cart' })}
                  style={[
                    isCompactMobile ? styles.mobileCartBtn : styles.cartUtilityPill,
                    (route.name === 'cart' || route.name === 'checkout') &&
                      styles.utilityPillActive,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Giỏ hàng, ${cartCount} sản phẩm`}
                >
                  <Feather
                    name="shopping-bag"
                    size={isCompactMobile ? iconSize.md : iconSize.sm}
                    color={
                      route.name === 'cart' || route.name === 'checkout'
                        ? colors.accent
                        : colors.ink
                    }
                  />
                  {!isCompactMobile ? <Text style={styles.utilityText}>Giỏ hàng</Text> : null}
                  <View
                    style={[
                      styles.cartCountBadge,
                      isCompactMobile && styles.cartCountBadgeMobile,
                    ]}
                  >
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
                accessibilityRole="button"
                accessibilityLabel="Công cụ giả lập QA"
              >
                <Text style={styles.qaToggleText}>
                  {nextFault !== 'NONE' ? 'QA!' : isCompactMobile ? 'QA' : 'QA Sim'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Expandable Mobile Search Bar */}
        {isCompactMobile && mobileSearchOpen ? (
          <View style={styles.mobileSearchDrawer}>
            <View
              style={[
                styles.mobileInlineSearch,
                searchFocused && styles.headerSearchBoxFocused,
                searchFocused && webFocusRing,
              ]}
            >
              <Feather name="search" size={iconSize.sm} color={colors.muted} />
              <TextInput
                value={headerQuery}
                onChangeText={setHeaderQuery}
                onSubmitEditing={handleHeaderSearch}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                onKeyPress={(e) => {
                  if (e.nativeEvent.key === 'Escape') {
                    setMobileSearchOpen(false);
                  }
                }}
                placeholder="Tìm áo, quần, blazer..."
                placeholderTextColor={colors.muted}
                style={[styles.mobileSearchField, webOutlineNone]}
                returnKeyType="search"
                autoFocus
                accessibilityLabel="Ô tìm kiếm sản phẩm"
              />
              {headerQuery ? (
                <Pressable
                  onPress={handleClearSearch}
                  style={styles.mobileSearchClear}
                  accessibilityRole="button"
                  accessibilityLabel="Xóa từ khóa"
                >
                  <Feather name="x" size={iconSize.xs} color={colors.ink} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={handleHeaderSearch}
                style={styles.headerSearchBtn}
                accessibilityRole="button"
                accessibilityLabel="Thực hiện tìm kiếm"
              >
                <Text style={styles.headerSearchBtnText}>Tìm</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Tier 2 Desktop/Tablet Bar: Amber Category Pill + Nav Pills + Coral Quick-Buy CTA */}
        {!isCompactMobile ? (
          <View style={styles.tierTwo}>
            <Pressable
              onPress={() => navigate({ name: 'catalog', view: 'products' })}
              style={styles.amberCategoryBtn}
              accessibilityRole="button"
              accessibilityLabel="Danh mục sản phẩm"
            >
              <Feather name="menu" size={iconSize.sm} color={colors.amberInk} />
              <Text style={styles.amberCategoryText}>Danh mục sản phẩm</Text>
            </Pressable>

            <View style={styles.navActions}>
              <NavTab
                label="Trang chủ"
                active={route.name === 'catalog' && (route.view ?? 'home') === 'home'}
                onPress={() => navigate({ name: 'catalog', view: 'home' })}
              />
              <NavTab
                label="Sản phẩm"
                active={
                  (route.name === 'catalog' && route.view === 'products') ||
                  route.name === 'product'
                }
                onPress={() => navigate({ name: 'catalog', view: 'products' })}
              />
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
              <NavTab
                label="Quản trị"
                active={route.name === 'admin'}
                onPress={() => navigate({ name: 'admin', tab: 'orders' })}
              />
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
                  ? navigate({ name: cartCount > 0 ? 'checkout' : 'catalog' })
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
      </View>

      {/* Floating overlay toast notification (không gây layout shift, không che header) */}
      {toast ? (
        <View
          pointerEvents="box-none"
          style={[styles.toastWrap, isCompactMobile && styles.toastWrapMobile]}
          accessibilityLiveRegion="polite"
          {...(Platform.OS === 'web' ? ({ 'aria-live': 'polite', role: 'status' } as object) : {})}
        >
          <FadeSlideIn key={toast.id} distance={8} duration={200}>
            <View
              style={[
                styles.toast,
                shadows.lifted,
                toast.tone === 'error' && styles.toastError,
                toast.tone === 'success' && styles.toastSuccess,
              ]}
            >
              <Feather
                name={
                  toast.tone === 'error'
                    ? 'alert-circle'
                    : toast.tone === 'success'
                      ? 'check-circle'
                      : 'info'
                }
                size={iconSize.md}
                color="#FFFFFF"
              />
              <Text style={styles.toastText}>{toast.message}</Text>
              <Pressable
                onPress={clearToast}
                style={styles.toastDismissBtn}
                accessibilityRole="button"
                accessibilityLabel="Đóng thông báo"
              >
                <Feather name="x" size={iconSize.sm} color="#FFFFFF" />
              </Pressable>
            </View>
          </FadeSlideIn>
        </View>
      ) : null}

      {/* Active route renderer */}
      <FadeSlideIn key={routeKey} distance={10} duration={260} style={styles.body}>
        {route.name === 'catalog' ? (
          <CatalogScreen
            viewMode={route.view ?? 'home'}
            externalSearch={catalogSearchTrigger}
          />
        ) : null}
        {route.name === 'product' ? (
          <ProductDetailScreen
            productId={route.productId}
            initialColor={route.initialColor}
          />
        ) : null}
        {route.name === 'tryon' ? (
          <TryOnStudioScreen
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
        {route.name === 'addresses' ? <AddressesScreen /> : null}
        {route.name === 'cart' ? <CartScreen /> : null}
        {route.name === 'checkout' ? <CheckoutScreen /> : null}
        {route.name === 'order-success' ? (
          <OrderSuccessScreen order={route.order} replayed={route.replayed} />
        ) : null}
        {route.name === 'orders' ? <OrdersListScreen /> : null}
        {route.name === 'order-detail' ? <OrderDetailScreen orderId={route.orderId} /> : null}
        {route.name === 'admin' ? <AdminWorkspaceScreen initialTab={route.tab} /> : null}
      </FadeSlideIn>

      {/* Thumb-friendly Bottom Navigation Bar on Mobile */}
      {isCompactMobile ? (
        <View style={[styles.mobileTabBar, shadows.card]}>
          <MobileBottomTab
            icon="home"
            label="Trang chủ"
            active={route.name === 'catalog' && (route.view ?? 'home') === 'home'}
            onPress={() => navigate({ name: 'catalog', view: 'home' })}
          />
          <MobileBottomTab
            icon="grid"
            label="Sản phẩm"
            active={
              (route.name === 'catalog' && route.view === 'products') || route.name === 'product'
            }
            onPress={() => navigate({ name: 'catalog', view: 'products' })}
          />
          <MobileBottomTab
            icon="sparkles"
            label="Thử đồ"
            active={route.name === 'tryon' || route.name === 'live-tryon'}
            onPress={() => navigate({ name: 'tryon' })}
          />
          <MobileBottomTab
            icon="package"
            label={!user || user.role === 'CUSTOMER' ? 'Đơn hàng' : 'Quản trị'}
            active={
              route.name === 'orders' ||
              route.name === 'order-detail' ||
              route.name === 'admin'
            }
            onPress={() =>
              user && user.role !== 'CUSTOMER'
                ? navigate({ name: 'admin', tab: 'orders' })
                : navigate({ name: 'orders' })
            }
          />
          <MobileBottomTab
            icon="user"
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
    </RootView>
  );
}

type FeatherIconName = React.ComponentProps<typeof Feather>['name'];

/** Compact bottom navigation tab for mobile viewports with subtle active emerald tint. */
function MobileBottomTab({
  icon,
  label,
  active,
  onPress,
}: {
  icon: FeatherIconName | 'sparkles';
  label: string;
  active: boolean;
  onPress: () => void;
}): React.ReactElement {
  const resolvedIcon: FeatherIconName = icon === 'sparkles' ? 'camera' : icon;
  return (
    <Pressable
      onPress={onPress}
      style={[styles.mobileTabBtn, active && styles.mobileTabBtnActive]}
      accessibilityRole="tab"
      accessibilityLabel={label}
    >
      <Feather
        name={resolvedIcon}
        size={iconSize.md}
        color={active ? colors.accent : colors.muted}
      />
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
  icon,
  label,
  active,
  onPress,
}: {
  icon?: FeatherIconName;
  label: string;
  active: boolean;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.utilityPill, webTransition, active && styles.utilityPillActive]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {icon ? (
        <Feather name={icon} size={iconSize.xs} color={active ? colors.accent : colors.ink} />
      ) : null}
      <Text style={[styles.utilityText, active && { color: colors.accent }]} numberOfLines={1}>
        {label}
      </Text>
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
    flexShrink: 0,
    zIndex: 30,
    ...(Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(16px)', position: 'sticky', top: 0 } as unknown as ViewStyle)
      : {}),
  },
  tierOne: {
    width: '100%',
    maxWidth: 1366,
    alignSelf: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  tierOneMobile: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    flexWrap: 'nowrap',
    gap: spacing.xs,
  },
  brandBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
    minHeight: 40,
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
    width: 30,
    height: 30,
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
  mobileSearchDrawer: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    paddingTop: 2,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  mobileInlineSearch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingLeft: spacing.md,
    paddingRight: 4,
    height: 40,
    gap: spacing.xs,
  },
  mobileSearchField: {
    flex: 1,
    minWidth: 0,
    fontFamily: typography.sans,
    fontSize: 14,
    color: colors.ink,
    paddingVertical: 0,
  },
  mobileSearchClear: {
    width: 28,
    height: 28,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  mobileIconBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
  },
  mobileIconBtnActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  mobileCartBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cartCountBadgeMobile: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
  },
  qaToggleMobile: {
    minHeight: 36,
    paddingHorizontal: 8,
    paddingVertical: 4,
    justifyContent: 'center',
    borderColor: colors.border,
  },
  brandTagline: {
    fontFamily: typography.sans,
    fontSize: 11,
    color: colors.muted,
    fontWeight: '600',
  },
  headerSearchBox: {
    flex: 1,
    maxWidth: 480,
    minWidth: 180,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingLeft: spacing.md,
    paddingRight: 4,
    height: 40,
  },
  headerSearchBoxFocused: {
    borderColor: colors.accent,
    backgroundColor: colors.surface,
  },
  headerSearchInput: {
    flex: 1,
    minWidth: 0,
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    paddingVertical: 0,
  },
  searchClearBtn: {
    width: 26,
    height: 26,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  headerSearchBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  headerSearchBtnText: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  utilityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  utilityRowMobile: {
    flexWrap: 'nowrap',
    gap: 6,
  },
  utilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
    maxWidth: 1366,
    alignSelf: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  amberCategoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.amber,
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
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
    position: Platform.OS === 'web' ? ('fixed' as unknown as 'absolute') : 'absolute',
    top: Platform.OS === 'web' ? 108 : 88,
    right: spacing.xl,
    maxWidth: 420,
    width: '90%',
    zIndex: 100,
  },
  toastWrapMobile: {
    top: 62,
    left: spacing.md,
    right: spacing.md,
    maxWidth: undefined,
    width: undefined,
  },
  toast: {
    backgroundColor: colors.ink,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  toastError: { backgroundColor: colors.danger },
  toastSuccess: { backgroundColor: colors.success },
  toastText: { fontFamily: typography.sans, fontSize: 13, lineHeight: 18, color: '#FFFFFF', flex: 1 },
  toastDismissBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  body: {
    flex: 1,
    minHeight: 0,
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
