import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { fashionApi } from '../../api/client';
import {
  FadeSlideIn,
  FloatingAmbient,
  InteractiveCard,
  ShimmerBlock,
} from '../../components/Motion';
import { QuickViewModal } from '../../components/QuickViewModal';
import { EditorialButton, GarmentArtwork, StateCard } from '../../components/UiPrimitives';
import { OfferGrid, StorefrontFooter, matchDemoOffers } from './StorefrontMerchandising';
import { VoucherStrip } from '../../components/VoucherStrip';
import { useApp, type AssistantPick } from '../../state/AppContext';
import {
  colors,
  radius,
  resolveColorSwatch,
  shadows,
  spacing,
  typography,
} from '../../theme/tokens';
import { findProductImageForColor } from '../../utils/product-images';
import { ApiClientError, CatalogFacets, Category, EntityId, Product, ProductAudience, ProductSort } from '../../types/api';
import { displayProductName, formatVnd, getLowestActivePrice, getTotalActiveStock } from '../../utils/format';

const AUDIENCES: Record<ProductAudience, string> = { MEN: 'Nam', WOMEN: 'Nữ', UNISEX: 'Cho cả nam và nữ' };
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', 'XXXL'];
const SORT_OPTIONS: Array<{ value: ProductSort; label: string }> = [
  { value: 'POPULAR', label: 'Nổi bật nhất' },
  { value: 'NEWEST', label: 'Mới nhất' },
  { value: 'PRICE_ASC', label: 'Giá tăng dần' },
  { value: 'PRICE_DESC', label: 'Giá giảm dần' },
];

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

/** Đọc lại sản phẩm công khai và chỉ giữ các biến thể còn hàng mà trợ lý đã chọn. */
async function fetchAssistantPicks(picks: AssistantPick[]) {
  const results = await Promise.all(picks.map(async ({ productId, variantIds }) => {
    try {
      const product = await fashionApi.getProduct(productId);
      const selected = new Set(variantIds);
      const variants = product.variants.filter(({ id, status, stockQuantity }) =>
        selected.has(id) && status === 'ACTIVE' && stockQuantity > 0);
      return variants.length ? { ...product, variants } : undefined;
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404) return undefined;
      throw error;
    }
  }));
  const items = results.filter((product): product is Product => product !== undefined);
  return { items, total: items.length, page: 1 };
}

/**
 * Full-screen Fashion Storefront supporting:
 * - "home" (Trang chủ) & "products" (Sản phẩm) views
 * - Horizontal carousels with left/right ‹ › scroll buttons for Categories, Vouchers, and Best Sellers
 * - Centered scaling Hover Action icons on each product card
 * - Sticky right-edge reopen handle whenever the Search/Filter sidebar is collapsed
 */
export function CatalogScreen({
  viewMode = 'home',
  initialQuery,
  initialCategoryId,
  initialAudience,
  assistantPicks,
  season,
  onOpenChat,
}: {
  viewMode?: 'home' | 'products' | 'offers';
  initialCategoryId?: EntityId;
  initialAudience?: ProductAudience;
  assistantPicks?: AssistantPick[];
  season?: 'summer' | 'winter';
  initialQuery?: string;
  onOpenChat: () => void;
}): React.ReactElement {
  const { user, navigate, refreshCart, handleApiError, showToast, recentlyViewed, demoOffers } = useApp();
  const { width } = useWindowDimensions();

  const isDesktop = width >= 920;
  const isCompact = width < 768;
  const showingAssistantPicks = Boolean(assistantPicks?.length);

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [allActiveProducts, setAllActiveProducts] = useState<Product[]>([]);
  const [facets, setFacets] = useState<CatalogFacets>();
  const [audience, setAudience] = useState<ProductAudience | undefined>(initialAudience);
  const [total, setTotal] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const pageSize = 8;

  const [searchInput, setSearchInput] = useState<string>(initialQuery ?? '');
  const [suggestions, setSuggestions] = useState<Array<{ id: EntityId; name: string }>>([]);
  const [recommended, setRecommended] = useState<Product[]>([]);
  const [bestSellers, setBestSellers] = useState<Product[]>([]);
  const featured = allActiveProducts.find((item) => item.images.length);
  const [appliedQ, setAppliedQ] = useState<string>(initialQuery ?? '');
  const [selectedCategoryId, setSelectedCategoryId] = useState<EntityId | undefined>(initialCategoryId);
  const [selectedSize, setSelectedSize] = useState<string | undefined>(undefined);
  const [selectedColor, setSelectedColor] = useState<string | undefined>(undefined);
  const [priceInput, setPriceInput] = useState({ min: '', max: '' });
  const [priceRange, setPriceRange] = useState({ min: '', max: '' });
  const [priceError, setPriceError] = useState(false);
  const [inStock, setInStock] = useState(false);
  const [materialInput, setMaterialInput] = useState('');
  const [material, setMaterial] = useState('');
  const [minRating, setMinRating] = useState<number>();
  const [sort, setSort] = useState<ProductSort>('NEWEST');

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(width >= 920 && viewMode === "products" && !showingAssistantPicks);
  const [quickAddBusyId, setQuickAddBusyId] = useState<EntityId | null>(null);
  const [quickViewState, setQuickViewState] = useState<{
    product: Product;
    color?: string;
  } | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const catalogRequest = useRef(0);

  // Horizontal carousel scroll refs & offsets
  const catScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const catScrollX = useRef<number>(0);



  useEffect(() => {
    const q = searchInput.trim().slice(0, 100);
    if (fashionApi.isMockMode() || q.length < 2 || q === appliedQ) {
      setSuggestions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void fashionApi.suggestProducts(q)
        .then((items) => { if (active) setSuggestions(items); })
        .catch(() => { if (active) setSuggestions([]); });
    }, 280);
    return () => { active = false; clearTimeout(timer); };
  }, [searchInput, appliedQ]);

  useEffect(() => {
    if (viewMode !== 'home' || fashionApi.isMockMode()) return;
    let active = true;
    setRecommended([]);
    void fashionApi.listRecommendations(false).then((items) => {
      if (active) setBestSellers(items);
    }).catch(() => undefined);
    if (user?.role === 'CUSTOMER') {
      void fashionApi.listRecommendations(true).then((items) => {
        if (active) setRecommended(items);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [viewMode, user?.id, user?.role]);

  const sidebarAnim = useRef(new Animated.Value(sidebarOpen ? 1 : 0)).current;
  const drawerSlideAnim = useRef(new Animated.Value(340)).current;
  useEffect(() => {
    Animated.timing(sidebarAnim, {
      toValue: sidebarOpen ? 1 : 0,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    if (!isDesktop) {
      if (sidebarOpen) {
        drawerSlideAnim.setValue(320);
        Animated.timing(drawerSlideAnim, {
          toValue: 0,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }).start();
      } else {
        drawerSlideAnim.setValue(320);
      }
    }
  }, [drawerSlideAnim, isDesktop, sidebarAnim, sidebarOpen]);

  /** Tải đồng thời danh mục, ảnh bìa và nhóm sản phẩm dùng trên trang chủ. */
  const fetchCategoriesAndSpotlight = useCallback(async () => {
    const [categoryResult, productResult, facetResult] = await Promise.allSettled([
      fashionApi.listCategories(),
      fashionApi.listProducts({ page: 1, pageSize: 28, sort: 'NEWEST' }),
      fashionApi.isMockMode() ? Promise.resolve(undefined) : fashionApi.getCatalogFacets(),
    ]);
    if (categoryResult.status === 'fulfilled') setCategories(categoryResult.value);
    if (productResult.status === 'fulfilled') setAllActiveProducts(productResult.value.items);
    if (facetResult.status === 'fulfilled') setFacets(facetResult.value);
    setSpotlightLoading(false);
  }, []);

  const [spotlightLoading, setSpotlightLoading] = useState(true);
  const [extraOfferProducts, setExtraOfferProducts] = useState<Product[]>([]);
  const [offerLoading, setOfferLoading] = useState(false);

  useEffect(() => {
    if (viewMode === 'products') return;
    let active = true;
    const known = new Set(allActiveProducts.map(({ id }) => id));
    const missing = [...new Set(demoOffers.flatMap(({ productId }) => productId && !known.has(productId) ? [productId] : []))];
    setOfferLoading(missing.length > 0);
    void Promise.allSettled(missing.map((id) => fashionApi.getProduct(id))).then((results) => {
      if (!active) return;
      setExtraOfferProducts(results.flatMap((item) => item.status === 'fulfilled' ? [item.value] : []));
      setOfferLoading(false);
    });
    return () => { active = false; };
  }, [allActiveProducts, demoOffers, viewMode]);

  /** Fetch paginated ACTIVE products matching current filters and sort order. */
  const fetchProducts = useCallback(
    async (targetPage: number, append: boolean) => {
      const request = ++catalogRequest.current;
      setLoadingMore(append);
      if (!append) setLoading(true);
      setError(null);
      try {
        const res = assistantPicks?.length ? await fetchAssistantPicks(assistantPicks) : await fashionApi.listProducts({
          page: targetPage,
          pageSize,
          q: appliedQ || undefined,
          categoryId: selectedCategoryId,
          audience,
          size: selectedSize,
          color: selectedColor,
          minPrice: priceRange.min || undefined,
          maxPrice: priceRange.max || undefined,
          inStock,
          material: material || undefined,
          minRating,
          sort,
          season,
        });
        if (request !== catalogRequest.current) return;
        setProducts((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
        setPage(res.page);
      } catch (err) {
        if (request === catalogRequest.current) {
          setError(handleApiError(err, 'Không thể tải danh sách sản phẩm.'));
        }
      } finally {
        if (request === catalogRequest.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [appliedQ, assistantPicks, audience, handleApiError, inStock, material, minRating, priceRange, season, selectedCategoryId, selectedColor, selectedSize, sort],
  );

  useEffect(() => {
    void fetchCategoriesAndSpotlight();
  }, [fetchCategoriesAndSpotlight]);

  useEffect(() => {
    if (viewMode !== "offers") void fetchProducts(1, false);
  }, [fetchProducts, viewMode]);

  /** Clear all active search, category, size, color, and sort filters. */
  const clearFilters = () => {
    if (showingAssistantPicks) {
      navigate({ name: 'catalog', view: 'products' });
      return;
    }
    setSearchInput('');
    setAppliedQ('');
    setSelectedCategoryId(undefined);
    setAudience(undefined);
    setSelectedSize(undefined);
    setSelectedColor(undefined);
    setPriceInput({ min: '', max: '' });
    setPriceRange({ min: '', max: '' });
    setPriceError(false);
    setInStock(false);
    setMaterialInput('');
    setMaterial('');
    setMinRating(undefined);
    setSort('NEWEST');
  };

  /** Mở chọn size/màu nếu khách còn nhiều biến thể khả dụng. */
  const handleQuickAddToCart = async (product: Product, preferredColor?: string) => {
    if (quickAddBusyId) return;
    const choices = product.variants.filter((variant) =>
      variant.status === 'ACTIVE' && variant.stockQuantity > 0 &&
      (!preferredColor || variant.color === preferredColor),
    );
    if (!choices.length) {
      navigate({ name: 'product', productId: product.id, initialColor: preferredColor });
      return;
    }
    if (choices.length > 1) {
      setQuickViewState({ product, color: preferredColor });
      return;
    }
    const firstAvailable = choices[0];
    if (!user) {
      showToast('info', 'Vui lòng đăng nhập để thêm sản phẩm vào giỏ.');
      navigate({ name: 'auth', mode: 'login' });
      return;
    }
    if (user.role !== 'CUSTOMER') {
      showToast('error', 'Tài khoản Quản trị/Nhân viên không dùng giỏ hàng.');
      return;
    }

    setQuickAddBusyId(product.id);
    try {
      await fashionApi.addCartItem({ variantId: firstAvailable.id, quantity: 1 });
      await refreshCart();
      showToast(
        'success',
        `Đã thêm ${product.name} (${firstAvailable.size}/${firstAvailable.color}) vào giỏ.`,
      );
    } catch (err) {
      showToast('error', handleApiError(err));
      if (err instanceof ApiClientError && err.code === 'OUT_OF_STOCK') {
        await fetchProducts(1, false);
      }
    } finally {
      setQuickAddBusyId(null);
    }
  };

  /** Scroll a horizontal ScrollView smoothly by a pixel delta. */
  const scrollHorizontal = (
    ref: React.RefObject<React.ComponentRef<typeof ScrollView> | null>,
    xTracker: React.MutableRefObject<number>,
    delta: number,
  ) => {
    const nextX = Math.max(0, xTracker.current + delta);
    xTracker.current = nextX;
    ref.current?.scrollTo({ x: nextX, animated: true });
  };

  const filterVariants = (allActiveProducts.length ? allActiveProducts : products).flatMap(({ variants }) => variants);
  const sizes = (facets?.sizes ?? [...new Set(filterVariants.map(({ size }) => size))]).slice().sort((a, b) =>
    (SIZE_ORDER.includes(a) ? SIZE_ORDER.indexOf(a) : SIZE_ORDER.length) -
    (SIZE_ORDER.includes(b) ? SIZE_ORDER.indexOf(b) : SIZE_ORDER.length) ||
    a.localeCompare(b, 'vi', { numeric: true }),
  );
  const availableColors = (facets?.colors ?? [...new Set(filterVariants.map(({ color }) => color))]).slice().sort((a, b) => a.localeCompare(b, 'vi'));

  const offers = matchDemoOffers(demoOffers, [...allActiveProducts, ...extraOfferProducts]);
  const newestByCategory = new Map<EntityId, Product>();
  for (const product of allActiveProducts) {
    if (!newestByCategory.has(product.categoryId)) newestByCategory.set(product.categoryId, product);
  }
  const newest = [...new Map([...newestByCategory.values(), ...allActiveProducts].map((product) => [product.id, product])).values()].slice(0, 8);
  const collections = [
    { slug: 'ao-thun-polo', title: 'Thời trang mùa hè', shade: '#fbedd4', season: 'summer' as const },
    { slug: 'ao-khoac-ao-len', title: 'Thời trang mùa đông', shade: '#e3eaf4', season: 'winter' as const },
    { slug: 'quan-jeans-quan-dai', title: 'Denim và những chiếc quần dễ phối', shade: '#e3eaf4' },
    { slug: 'vay-va-dam', title: 'Váy cho những buổi hẹn', shade: '#f3e6e1' },
  ].flatMap((collection) => {
    const category = categories.find(({ slug }) => slug === collection.slug);
    const image = category && (facets?.categoryCovers?.[category.id] ?? newestByCategory.get(category.id)?.images[0]);
    return category && image ? [{ ...collection, category, image }] : [];
  });

  const activeFilterCount =
    (audience ? 1 : 0) +
    (appliedQ ? 1 : 0) +
    (selectedCategoryId ? 1 : 0) +
    (selectedSize ? 1 : 0) +
    (selectedColor ? 1 : 0) +
    (priceRange.min || priceRange.max ? 1 : 0) +
    (inStock ? 1 : 0) +
    (material ? 1 : 0) +
    (minRating ? 1 : 0) +
    (sort !== 'NEWEST' ? 1 : 0);

  const columns = isDesktop
    ? sidebarOpen
      ? width >= 1380
        ? 4
        : width >= 1060
          ? 3
          : 2
      : width >= 1280
        ? 4
        : 3
    : width >= 340
      ? 2
      : 1;

  const cardWidthPercent: `${number}%` =
    columns === 4
      ? '23.8%'
      : columns === 3
        ? '32.2%'
        : columns === 2
          ? isCompact
            ? '48.4%'
            : '48.8%'
          : '100%';

  const selectedCategoryName = categories.find((c) => c.id === selectedCategoryId)?.name;

  /** Bean Farm styled right-hand sidebar with emerald headers ("DANH MỤC SẢN PHẨM" & "BỘ LỌC SẢN PHẨM"). */
  const renderFilterSidebarContent = () => (
    <View style={styles.sidebarBody}>
      <View style={styles.sidebarTopBar}>
        <View style={styles.sidebarTitleRow}>
          <Text style={styles.sidebarMainHeading}>Bộ lọc & Tìm kiếm</Text>
          {activeFilterCount > 0 ? (
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{activeFilterCount}</Text>
            </View>
          ) : null}
        </View>
        <Pressable
          onPress={() => setSidebarOpen(false)}
          style={styles.closeSidebarBtn}
          accessibilityRole="button"
          accessibilityLabel="Đóng thanh tìm kiếm"
        >
          <Text style={styles.closeSidebarText}>Thu gọn ✕</Text>
        </Pressable>
      </View>

      {/* Card 1: DANH MỤC SẢN PHẨM */}
      <View style={styles.sidebarBox}>
        <View style={styles.sidebarBoxHeader}>
          <Text style={styles.sidebarBoxHeaderText}>DANH MỤC SẢN PHẨM</Text>
        </View>
        <View style={styles.sidebarBoxContent}>
          <Pressable
            onPress={() => setSelectedCategoryId(undefined)}
            style={[styles.catTreeRow, !selectedCategoryId && styles.catTreeRowActive]}
          >
            <Text style={[styles.catTreeText, !selectedCategoryId && styles.catTreeTextActive]}>
              Tất cả thiết kế
            </Text>
            <Text style={styles.catTreePlus}>+</Text>
          </Pressable>
          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => setSelectedCategoryId(active ? undefined : cat.id)}
                style={[styles.catTreeRow, active && styles.catTreeRowActive]}
              >
                <Text style={[styles.catTreeText, active && styles.catTreeTextActive]}>
                  {cat.name}
                </Text>
                <Text style={[styles.catTreePlus, active && { color: colors.accent }]}>
                  {active ? '−' : '+'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Card 2: BỘ LỌC SẢN PHẨM */}
      <View style={styles.sidebarBox}>
        <View style={styles.sidebarBoxHeader}>
          <Text style={styles.sidebarBoxHeaderText}>BỘ LỌC SẢN PHẨM</Text>
        </View>
        <View style={styles.sidebarBoxContent}>
          <Text style={styles.subLabel}>TÌM THEO TÊN HOẶC MÃ</Text>
          <View style={styles.searchInputWrap}>
            <TextInput
              value={searchInput}
              onChangeText={setSearchInput}
              onSubmitEditing={() => setAppliedQ(searchInput.trim())}
              placeholder="Áo sơ mi, quần bò, mã sản phẩm…"
              placeholderTextColor={colors.muted}
              style={styles.searchInput}
              returnKeyType="search"
            />
            {searchInput.length > 0 ? (
              <Pressable
                onPress={() => {
                  setSearchInput('');
                  setAppliedQ('');
                }}
                style={styles.clearInputBtn}
              >
                <Text style={styles.clearInputText}>✕</Text>
              </Pressable>
            ) : null}
          </View>
          {suggestions.map((product) => (
            <Pressable key={product.id} accessibilityRole="button" accessibilityLabel={`Gợi ý ${product.name}`}
              style={styles.catTreeRow} onPress={() => navigate({ name: 'product', productId: product.id })}>
              <Text style={styles.catTreeText}>{product.name}</Text>
            </Pressable>
          ))}
          <EditorialButton
            label="Tìm sản phẩm"
            compact
            onPress={() => setAppliedQ(searchInput.trim())}
          />

          <View style={styles.sidebarDivider} />
          <Text style={styles.subLabel}>TRANG PHỤC DÀNH CHO</Text>
          <View style={styles.chipRow}>
            {(Object.keys(AUDIENCES) as ProductAudience[]).map((value) =>
              <FilterChip key={value} label={AUDIENCES[value]} active={audience === value}
                onPress={() => setAudience(audience === value ? undefined : value)} />,
            )}
          </View>
          <View style={styles.sidebarDivider} />
          <Text style={styles.subLabel}>CHỌN KÍCH CỠ</Text>
          <View style={styles.chipRow}>
            {sizes.map((sz) => (
              <FilterChip
                key={sz}
                label={sz}
                active={selectedSize === sz}
                onPress={() => setSelectedSize(selectedSize === sz ? undefined : sz)}
              />
            ))}
          </View>

          <View style={styles.sidebarDivider} />
          <Text style={styles.subLabel}>CHỌN MÀU SẮC</Text>
          <View style={styles.chipRow}>
            {availableColors.map((clr) => (
              <FilterChip
                key={clr}
                label={clr}
                swatch={resolveColorSwatch(clr)}
                active={selectedColor === clr}
                onPress={() => setSelectedColor(selectedColor === clr ? undefined : clr)}
              />
            ))}
          </View>

          <View style={styles.sidebarDivider} />
          <Text style={styles.subLabel}>GIÁ (VNĐ)</Text>
          <View style={styles.searchInputWrap}>
            <TextInput
              accessibilityLabel="Giá từ"
              placeholder="Giá từ"
              value={priceInput.min}
              style={styles.searchInput}
              keyboardType="number-pad"
              maxLength={10}
              onChangeText={(min) => setPriceInput((current) => ({ ...current, min: min.replace(/\D/g, '') }))}
            />
          </View>
          <View style={styles.searchInputWrap}>
            <TextInput
              accessibilityLabel="Giá đến"
              placeholder="Giá đến"
              value={priceInput.max}
              style={styles.searchInput}
              keyboardType="number-pad"
              maxLength={10}
              onChangeText={(max) => setPriceInput((current) => ({ ...current, max: max.replace(/\D/g, '') }))}
            />
          </View>
          {priceError ? <Text accessibilityRole="alert">Giá từ cần nhỏ hơn hoặc bằng giá đến.</Text> : null}
          <EditorialButton
            label="Lọc theo giá"
            compact variant="secondary"
            onPress={() => {
              const invalid = Boolean(priceInput.min && priceInput.max && Number(priceInput.min) > Number(priceInput.max));
              setPriceError(invalid);
              if (!invalid) setPriceRange(priceInput);
            }}
          />
          <FilterChip label="Chỉ hiện còn hàng" active={inStock} onPress={() => setInStock(!inStock)} />

          <View style={styles.sidebarDivider} />
          {!fashionApi.isMockMode() ? <>
            <Text style={styles.subLabel}>CHẤT LIỆU</Text>
            <View style={styles.searchInputWrap}>
              <TextInput accessibilityLabel="Lọc chất liệu" value={materialInput} maxLength={60}
                placeholder="Cotton, linen, denim…" style={styles.searchInput}
                onChangeText={setMaterialInput} onSubmitEditing={() => setMaterial(materialInput.trim())} />
            </View>
            <EditorialButton label="Áp dụng chất liệu" compact variant="secondary" onPress={() => setMaterial(materialInput.trim())} />
            <Text style={styles.subLabel}>ĐÁNH GIÁ TRUNG BÌNH</Text>
            <View style={styles.chipRow}>
              {[3, 4, 5].map((rating) => <FilterChip key={rating} label={`Từ ${rating} sao`} active={minRating === rating}
                onPress={() => setMinRating(minRating === rating ? undefined : rating)} />)}
            </View>
            <View style={styles.sidebarDivider} />
          </> : null}
          <Text style={styles.subLabel}>SẮP XẾP</Text>
          <View style={styles.chipRow}>
            {SORT_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                label={opt.label}
                active={sort === opt.value}
                onPress={() => setSort(opt.value)}
              />
            ))}
          </View>

          {activeFilterCount > 0 ? (
            <EditorialButton
              label="Xóa tất cả bộ lọc"
              variant="secondary"
              compact
              onPress={clearFilters}
              style={{ marginTop: spacing.xs }}
            />
          ) : null}
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.pageRoot, isDesktop && styles.pageRootDesktop]}>
      {/* Left/Main Full-Screen Scrollable Storefront */}
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, isCompact && styles.contentMobile]}
      >
        {viewMode === 'products' && !showingAssistantPicks && !season ? (
          /* Dedicated "Sản phẩm" Page Banner */
          <FadeSlideIn distance={12} duration={340}>
            <View style={[styles.productsBanner, isCompact && styles.productsBannerMobile, shadows.card]}>
              <Text
                style={[styles.productsBannerTitle, isCompact && styles.productsBannerTitleMobile]}
              >
                {selectedCategoryName ?? 'Tất cả sản phẩm'}
              </Text>
              <View style={styles.breadcrumbBar}>
                <Pressable onPress={() => navigate({ name: 'catalog', view: 'home' })}>
                  <Text style={styles.breadcrumbLink}>Trang chủ</Text>
                </Pressable>
                <Text style={styles.breadcrumbSep}>›</Text>
                <Text style={styles.breadcrumbCurrent}>
                  {selectedCategoryName ? selectedCategoryName : 'Tất cả sản phẩm'}
                </Text>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ width: '100%' }}
                contentContainerStyle={styles.circleCatScrollContent}
              >
                <View style={styles.circleCatRow}>
                  <Pressable
                    onPress={() => setSelectedCategoryId(undefined)}
                    style={[styles.circleCatItem, isCompact && styles.circleCatItemMobile]}
                  >
                    <View
                      style={[
                        styles.circleCatRing,
                        isCompact && styles.circleCatRingMobile,
                        !selectedCategoryId && styles.circleCatRingActive,
                      ]}
                    >
                      <Text style={styles.circleCatAll}>ALL</Text>
                    </View>
                    <Text style={styles.circleCatLabel}>Tất cả</Text>
                  </Pressable>
                  {categories.map((cat) => {
                    const catProducts = allActiveProducts.filter((p) => p.categoryId === cat.id);
                    const repImage = facets?.categoryCovers?.[cat.id]?.url ?? catProducts.find(({ images }) => images.length)?.images[0]?.url;
                    const active = selectedCategoryId === cat.id;
                    return (
                      <Pressable
                        key={cat.id}
                        onPress={() => setSelectedCategoryId(active ? undefined : cat.id)}
                        style={[styles.circleCatItem, isCompact && styles.circleCatItemMobile]}
                      >
                        <View
                          style={[
                            styles.circleCatRing,
                            isCompact && styles.circleCatRingMobile,
                            active && styles.circleCatRingActive,
                          ]}
                        >
                          <GarmentArtwork
                            uri={repImage}
                            altText={cat.name}
                            height={isCompact ? 58 : 72}
                            hideCaption
                          />
                        </View>
                        <Text style={styles.circleCatLabel} numberOfLines={1}>
                          {cat.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          </FadeSlideIn>
        ) : viewMode === 'home' ? (
          /* Trang chủ và các danh mục đang bán. */
          <>
            <FadeSlideIn distance={14} duration={360}>
              <View style={[styles.mintHero, isCompact && styles.mintHeroMobile, shadows.card]}>
                <View style={styles.mintCircleBg} />
                <View style={styles.mintHeroCopy}>
                  <Text style={[styles.mintHeroTitle, isCompact && styles.mintHeroTitleMobile]}>
                    Mặc đẹp mỗi ngày
                  </Text>
                  <Text
                    style={[styles.mintHeroSubtitle, isCompact && styles.mintHeroSubtitleMobile]}
                  >
                    Tìm trang phục theo dịp, xem từng góc và chọn size phù hợp.
                  </Text>
                  <View style={styles.heroActions}>
                    <EditorialButton
                      label="Xem sản phẩm"
                      compact={isCompact}
                      onPress={() => navigate({ name: 'catalog', view: 'products' })}
                    />
                    <EditorialButton label="Xem giảm giá" variant="secondary" compact={isCompact}
                      onPress={() => navigate({ name: 'catalog', view: 'offers' })} />
                    {!fashionApi.isMockMode() ? <EditorialButton label="Hỏi trợ lý phối đồ"
                      variant="secondary" compact={isCompact} onPress={onOpenChat} /> : null}
                  </View>
                </View>

                {width >= 720 ? (
                  <FloatingAmbient style={styles.mintHeroVisual}>
                    <View style={shadows.lifted}>
                      <GarmentArtwork
                        uri={featured?.images[0]?.url ?? "asset://products/so-mi-linen.jpg"}
                        altText={featured?.name ?? "Áo sơ mi linen"}
                        height={215}
                      />
                    </View>
                  </FloatingAmbient>
                ) : null}
              </View>
            </FadeSlideIn>

            {categories.length > 0 ? (
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionHeading}>Danh mục nổi bật</Text>
                  <View style={styles.carouselHeaderRight}>
                    <Pressable onPress={() => navigate({ name: 'catalog', view: 'products' })}>
                      <Text style={styles.sectionLink}>Xem tất cả</Text>
                    </Pressable>
                    <View style={styles.arrowGroup}>
                      <Pressable
                        onPress={() => scrollHorizontal(catScrollRef, catScrollX, -280)}
                        style={styles.arrowBtn}
                        accessibilityLabel="Danh mục trước"
                      >
                        <Text style={styles.arrowText}>‹</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => scrollHorizontal(catScrollRef, catScrollX, 280)}
                        style={styles.arrowBtn}
                        accessibilityLabel="Danh mục tiếp"
                      >
                        <Text style={styles.arrowText}>›</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
                <ScrollView
                  ref={catScrollRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  scrollEventThrottle={16}
                  onScroll={(e) => {
                    catScrollX.current = e.nativeEvent.contentOffset.x;
                  }}
                >
                  <View style={styles.catStripRow}>
                    {categories.filter((cat) => !facets || Boolean(facets.categoryCounts[cat.id])).map((cat) => {
                      const catProducts = allActiveProducts.filter((p) => p.categoryId === cat.id);
                      const repImage = facets?.categoryCovers?.[cat.id]?.url ?? catProducts.find(({ images }) => images.length)?.images[0]?.url;
                      const active = selectedCategoryId === cat.id;
                      return (
                        <Pressable
                          key={cat.id}
                          onPress={() => navigate({ name: 'catalog', view: 'products', categoryId: cat.id })}
                          accessibilityRole="button"
                          accessibilityLabel={'Xem danh mục ' + cat.name}
                          style={[
                            styles.catSpotlightCard,
                            isCompact ? styles.catSpotlightCardMobile : shadows.soft,
                            active && styles.catSpotlightActive,
                          ]}
                        >
                          <View
                            style={
                              isCompact
                                ? [styles.catIconBoxMobile, active && styles.catIconBoxMobileActive]
                                : styles.catIconBox
                            }
                          >
                            <GarmentArtwork
                              uri={repImage}
                              altText={cat.name}
                              aspectRatio={1}
                              hideCaption
                              frameless
                            />
                          </View>
                          <Text
                            style={[
                              styles.catSpotlightTitle,
                              isCompact && styles.catSpotlightTitleMobile,
                            ]}
                            numberOfLines={2}
                          >
                            {cat.name}
                          </Text>
                          {!isCompact ? (
                            <Text style={styles.catSpotlightCount}>
                              {facets?.categoryCounts[cat.id] ?? catProducts.length} sản phẩm
                            </Text>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>
            ) : null}
          </>
        ) : null}

        {/* Voucher Ticket Strip */}
        {viewMode === 'home' && fashionApi.isMockMode() ? <VoucherStrip /> : null}

        {viewMode === 'home' && activeFilterCount === 0 ? [
          { title: 'Đã xem gần đây', items: recentlyViewed },
          { title: 'Gợi ý theo món bạn lưu và mua', items: recommended.slice(0, 4) },
          { title: 'Bán chạy', items: bestSellers.filter(({ id }) => !recommended.slice(0, 4).some((item) => item.id === id)).slice(0, 4) },
        ].filter(({ items }) => items.length > 0).map(({ title, items }) => (
          <View key={title} style={{ gap: spacing.sm, paddingVertical: spacing.md }}>
            <Text style={styles.sectionHeading}>{title}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ flexDirection: 'row', gap: spacing.md }}>
                {items.map((product) => (
                  <Pressable key={product.id} accessibilityRole="button" accessibilityLabel={product.name}
                    style={{ width: 146, gap: spacing.xs }}
                    onPress={() => navigate({ name: 'product', productId: product.id })}>
                    <GarmentArtwork uri={product.images[0]?.url} altText={product.name} height={154} />
                    <Text style={styles.catTreeText}>{product.name}</Text>
                    <Text style={styles.catTreeText}>{formatVnd(getLowestActivePrice(product))}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          </View>
        )) : null}

        {viewMode === 'home' && activeFilterCount === 0 && newest.length ? (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>Sản phẩm mới</Text>
              <EditorialButton label="Xem tất cả" variant="secondary" compact
                onPress={() => navigate({ name: 'catalog', view: 'products' })} />
            </View>
            <View style={styles.homeProductGrid}>
              {newest.map((product) => <ProductPortraitCard key={product.id} product={product}
                badgeColor={colors.amber} badgeTextColor={colors.amberInk} compactCard={isCompact}
                cardStyle={{ width: width >= 1160 ? '24%' : width >= 700 ? '32%' : '48%' }}
                busy={quickAddBusyId === product.id}
                onOpenDetail={(color) => navigate({ name: 'product', productId: product.id, initialColor: color })}
                onQuickView={(color) => setQuickViewState({ product, color })}
                onQuickAdd={(color) => void handleQuickAddToCart(product, color)} />)}
            </View>
          </View>
        ) : null}

        {viewMode === 'offers' || (viewMode === 'home' && activeFilterCount === 0 && offers.length > 0) ? (
          <View style={styles.offerSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>Mã giảm giá</Text>
              {viewMode === 'home' ? <EditorialButton label="Xem mọi ưu đãi" variant="secondary" compact
                onPress={() => navigate({ name: 'catalog', view: 'offers' })} /> : null}
            </View>
            <Text style={styles.offerNote}>Chọn đúng màu và cỡ ghi trên thẻ, rồi nhập mã khi đặt hàng.</Text>
            {offers.length ? <OfferGrid items={viewMode === 'home' ? offers.slice(0, 4) : offers} navigate={navigate} width={width} />
              : spotlightLoading || offerLoading ? <StateCard kind="loading" title="Đang tải ưu đãi" />
              : <StateCard kind="empty" title="Hiện chưa có mã giảm giá dùng được" actionLabel="Mua sắm tiếp"
                onAction={() => navigate({ name: 'catalog', view: 'products' })} />}
          </View>
        ) : null}

        {viewMode === 'home' && activeFilterCount === 0 && collections.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionHeading}>Khám phá theo phong cách</Text>
            <View style={styles.homeProductGrid}>
              {collections.map(({ category, title, image, shade, season: collectionSeason }) => (
                <Pressable key={category.id} accessibilityRole="button" accessibilityLabel={title}
                  onPress={() => navigate({ name: 'catalog', view: 'products', ...(collectionSeason ? { season: collectionSeason } : { categoryId: category.id }) })}
                  style={[styles.collectionCard, { backgroundColor: shade, width: width >= 735 ? '32%' : '100%' }]}>
                  <View style={styles.collectionCopy}>
                    <Text style={styles.collectionTitle}>{title}</Text>
                    <Text style={styles.sectionLink}>Xem bộ sưu tập ›</Text>
                  </View>
                  <View style={styles.collectionPhoto}>
                    <GarmentArtwork uri={image.url} altText={category.name} aspectRatio={1} hideCaption frameless />
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {/* "TẤT CẢ SẢN PHẨM" Airy Header + Inline Shopee-style Sort/Filter Strip */}
        {viewMode === "products" || activeFilterCount > 0 ? <>
        <View style={[styles.toolbarCard, isCompact ? styles.toolbarCardMobile : shadows.soft]}>
          <View style={styles.toolbarTop}>
            <View style={styles.toolbarMeta}>
              <Text style={[styles.allProductsTitle, isCompact && styles.allProductsTitleMobile]}>
                {showingAssistantPicks ? 'Sản phẩm trợ lý gợi ý'
                  : appliedQ ? `Kết quả cho “${appliedQ}”`
                    : season ? `Thời trang mùa ${season === 'summer' ? 'hè' : 'đông'}${audience ? ' · ' + AUDIENCES[audience] : ''}`
                      : 'Tất cả sản phẩm'}
              </Text>
              <Text style={styles.resultCount}>
                {loading ? 'Đang tải...' : `${total} sản phẩm`}
              </Text>
            </View>

            {showingAssistantPicks ? (
              <EditorialButton label="Xem tất cả sản phẩm" compact variant="secondary" onPress={clearFilters} />
            ) : <View style={styles.toolbarRightActions}>
              <Pressable
                onPress={() => setSidebarOpen((open) => !open)}
                style={[styles.toggleSidebarBtn, sidebarOpen && styles.toggleSidebarBtnActive]}
                accessibilityRole="button"
                accessibilityLabel={sidebarOpen ? 'Ẩn thanh tìm kiếm' : 'Mở thanh tìm kiếm'}
              >
                <Text style={styles.toggleSidebarText}>
                  {sidebarOpen ? 'Ẩn bộ lọc' : '⚙ Bộ lọc'}
                  {!sidebarOpen && activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                </Text>
              </Pressable>
            </View>}
          </View>

          {!showingAssistantPicks && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.mobileSortStrip}>
                {SORT_OPTIONS.map((opt) => (
                  <FilterChip
                    key={opt.value}
                    label={opt.label}
                    active={sort === opt.value}
                    onPress={() => setSort(opt.value)}
                  />
                ))}
              </View>
            </ScrollView>
          )}

          {activeFilterCount > 0 ? (
            <View style={styles.activeFilterRow}>
              {appliedQ ? (
                <ActiveFilterTag
                  label={`Từ khóa: "${appliedQ}"`}
                  onRemove={() => {
                    setSearchInput('');
                    setAppliedQ('');
                  }}
                />
              ) : null}
              {selectedCategoryName ? (
                <ActiveFilterTag
                  label={`Danh mục: ${selectedCategoryName}`}
                  onRemove={() => setSelectedCategoryId(undefined)}
                />
              ) : null}
              {audience ? <ActiveFilterTag label={AUDIENCES[audience]} onRemove={() => setAudience(undefined)} /> : null}
              {inStock ? <ActiveFilterTag label="Còn hàng" onRemove={() => setInStock(false)} /> : null}
              {priceRange.min || priceRange.max ? <ActiveFilterTag
                label={(priceRange.min ? formatVnd(priceRange.min) : '0 đ') + ' – ' + (priceRange.max ? formatVnd(priceRange.max) : 'Mọi giá')}
                onRemove={() => { setPriceRange({ min: '', max: '' }); setPriceInput({ min: '', max: '' }); setPriceError(false); }} /> : null}
              {material ? <ActiveFilterTag label={material} onRemove={() => { setMaterial(''); setMaterialInput(''); }} /> : null}
              {minRating ? <ActiveFilterTag label={'Từ ' + minRating + ' sao'} onRemove={() => setMinRating(undefined)} /> : null}
              {selectedSize ? (
                <ActiveFilterTag
                  label={`Cỡ: ${selectedSize}`}
                  onRemove={() => setSelectedSize(undefined)}
                />
              ) : null}
              {selectedColor ? (
                <ActiveFilterTag
                  label={`Màu: ${selectedColor}`}
                  onRemove={() => setSelectedColor(undefined)}
                />
              ) : null}
              {sort !== 'NEWEST' ? (
                <ActiveFilterTag
                  label={`Xếp: ${SORT_OPTIONS.find((s) => s.value === sort)?.label ?? sort}`}
                  onRemove={() => setSort('NEWEST')}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Main Tall 3:4 Rectangular Portrait Product Grid */}
        {loading ? (
          <View style={styles.grid}>
            {[0, 1, 2].map((idx) => (
              <View
                key={idx}
                style={[styles.skeletonCard, shadows.soft, { width: cardWidthPercent }]}
              >
                <ShimmerBlock height={320} borderRadius={radius.md} />
                <ShimmerBlock height={18} width="75%" borderRadius={radius.pill} />
                <ShimmerBlock height={14} width="45%" borderRadius={radius.pill} />
              </View>
            ))}
          </View>
        ) : error && products.length === 0 ? (
          <StateCard
            kind="error"
            title="Không thể tải danh sách sản phẩm"
            message={error}
            actionLabel="Thử lại"
            onAction={() => void fetchProducts(1, false)}
          />
        ) : products.length === 0 ? (
          <StateCard
            kind="empty"
            title="Không có sản phẩm phù hợp"
            message={showingAssistantPicks ? 'Các mẫu được gợi ý hiện không còn hàng. Bạn có thể xem sản phẩm khác.' :
              'Hãy điều chỉnh từ khóa hoặc xóa bộ lọc hiện tại để xem lại toàn bộ sản phẩm.'}
            actionLabel={showingAssistantPicks ? 'Xem tất cả sản phẩm' : 'Xóa bộ lọc'}
            onAction={clearFilters}
          />
        ) : (
          <>
            {error ? (
              <StateCard
                kind="error"
                title="Lỗi làm mới dữ liệu"
                message={error}
                actionLabel="Thử lại"
                onAction={() => void fetchProducts(page, false)}
              />
            ) : null}

            <View style={[styles.grid, isCompact && styles.gridMobile]}>
              {products.map((product, idx) => {
                const totalStock = getTotalActiveStock(product);
                const badgeText =
                  totalStock === 0
                    ? 'Hết hàng'
                    : totalStock <= 3
                      ? `Còn ${totalStock}`
                      : undefined;
                return (
                  <FadeSlideIn
                    key={product.id + ':' + (selectedColor ?? '')}
                    delay={Math.min(idx * 40, 200)}
                    distance={14}
                    style={{ width: cardWidthPercent }}
                  >
                    <ProductPortraitCard
                      product={product}
                      initialColor={selectedColor}
                      compactCard={isCompact}
                      cardStyle={{ width: '100%' }}
                      badgeText={badgeText}
                      badgeColor={colors.coralRed}
                      badgeTextColor="#FFFFFF"
                      busy={quickAddBusyId === product.id}
                      onOpenDetail={(color) =>
                        navigate({
                          name: 'product', productId: product.id, initialColor: color,
                          initialVariantId: showingAssistantPicks ? product.variants.find((variant) => variant.color === color)?.id : undefined,
                        })
                      }
                      onQuickView={(color) => setQuickViewState({ product, color })}
                      onQuickAdd={(color) => void handleQuickAddToCart(product, color)}
                    />
                  </FadeSlideIn>
                );
              })}
            </View>

            {products.length < total ? (
              <View style={styles.loadMoreWrap}>
                <EditorialButton
                  label={
                    loadingMore ? 'Đang tải thêm...' : `Tải thêm (${products.length}/${total})`
                  }
                  variant="secondary"
                  loading={loadingMore}
                  onPress={() => void fetchProducts(page + 1, true)}
                />
              </View>
            ) : null}
          </>
        )}
        </> : null}
        <StorefrontFooter navigate={navigate} onOpenChat={fashionApi.isMockMode() ? undefined : onOpenChat} />
      </ScrollView>

      {/* Full-height Docked Right Sidebar on Desktop — flush with header */}
      {isDesktop ? (
        <Animated.View
          style={[
            styles.desktopDockedSidebar,
            {
              width: sidebarAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 324],
              }),
              opacity: sidebarAnim,
              borderLeftWidth: sidebarOpen ? 1 : 0,
            },
          ]}
        >
          {sidebarOpen ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.dockedSidebarScroll}
            >
              {renderFilterSidebarContent()}
            </ScrollView>
          ) : null}
        </Animated.View>
      ) : null}

      {/* Floating Right-Edge Handle Tab on Desktop only (Mobile uses clean inline filter pill without blocking products) */}
      {!sidebarOpen && isDesktop && viewMode === 'products' && !showingAssistantPicks ? (
        <Pressable
          onPress={() => setSidebarOpen(true)}
          style={[styles.edgeReopenHandle, shadows.lifted]}
          accessibilityRole="button"
          accessibilityLabel="Mở nhanh thanh bộ lọc"
        >
          <Text style={styles.edgeHandleArrow}>‹</Text>
          <Text style={styles.edgeHandleText}>Bộ lọc</Text>
          {activeFilterCount > 0 ? (
            <View style={styles.edgeHandleBadge}>
              <Text style={styles.edgeHandleBadgeText}>{activeFilterCount}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}

      {/* Mobile/Tablet Smooth Slide-Over Drawer Modal */}
      {!isDesktop ? (
        <Modal
          visible={sidebarOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setSidebarOpen(false)}
        >
          <View style={styles.drawerOverlay}>
            <Pressable style={styles.drawerBackdrop} onPress={() => setSidebarOpen(false)} />
            <Animated.View
              style={[
                styles.mobileDrawer,
                shadows.lifted,
                { transform: [{ translateX: drawerSlideAnim }] },
              ]}
            >
              <ScrollView showsVerticalScrollIndicator={false}>
                {renderFilterSidebarContent()}
              </ScrollView>
            </Animated.View>
          </View>
        </Modal>
      ) : null}

      {/* Quick View Modal triggered from Hover Overlay */}
      <QuickViewModal
        product={quickViewState?.product ?? null}
        initialColor={quickViewState?.color}
        onClose={() => setQuickViewState(null)}
        onOpenFullDetail={(pid, color) =>
          navigate({ name: 'product', productId: pid, initialColor: color })
        }
        onStockChanged={() => void fetchProducts(1, false)}
      />
    </View>
  );
}

/**
 * Interactive multi-color product card featuring:
 * - Tall 3:4 portrait garment visual updating dynamically by chosen color swatch
 * - Perfectly centered, large scaling Hover Action Toolbar inside the garment frame
 * - Clickable circular color swatches with active ring indicator
 */
function ProductPortraitCard({
  product,
  initialColor,
  compactCard = false,
  cardStyle,
  badgeText,
  badgeColor,
  badgeTextColor,
  busy,
  onOpenDetail,
  onQuickView,
  onQuickAdd,
}: {
  product: Product;
  initialColor?: string;
  compactCard?: boolean;
  cardStyle?: object;
  badgeText?: string;
  badgeColor: string;
  badgeTextColor: string;
  busy: boolean;
  onOpenDetail: (selectedColor?: string) => void;
  onQuickView: (selectedColor?: string) => void;
  onQuickAdd: (selectedColor?: string) => void;
}): React.ReactElement {
  const activeVariants = product.variants.filter(({ status }) => status === 'ACTIVE');
  const uniqueColors = [...new Set(activeVariants.map(({ color }) => color))];
  const [selectedColor, setSelectedColor] = useState<string | undefined>(() =>
    initialColor && uniqueColors.includes(initialColor) ? initialColor
      : activeVariants.find(({ stockQuantity }) => stockQuantity > 0)?.color ?? uniqueColors[0]);
  const [hovered, setHovered] = useState(false);

  const hoverAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(hoverAnim, {
      toValue: hovered ? 1 : 0,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [hoverAnim, hovered]);

  const colorVariants = activeVariants.filter(({ color }) => color === selectedColor);
  const displayedVariants = colorVariants.length ? colorVariants : activeVariants;
  const totalStock = displayedVariants.reduce((total, variant) => total + variant.stockQuantity, 0);
  const uniqueSizes = [...new Set(displayedVariants.map(({ size }) => size))];
  const displayPrice = getLowestActivePrice({ ...product, variants: displayedVariants });
  const matchingImage = selectedColor ? findProductImageForColor(product.images, selectedColor) : undefined;
  const cardImage = matchingImage ?? product.images[0];

  return (
    <View
      style={[styles.cardWrap, compactCard && styles.cardWrapCompact, shadows.soft, cardStyle]}
      {...(Platform.OS === 'web'
        ? {
            onMouseEnter: () => setHovered(true),
            onMouseLeave: () => setHovered(false),
          }
        : {})}
    >
      <View style={styles.cardArtContainer}>
        <InteractiveCard
          onPress={() => onOpenDetail(selectedColor)}
          style={styles.card}
          accessibilityLabel={product.name}
        >
          <View style={styles.cardArtWrap}>
            <GarmentArtwork
              uri={cardImage?.url}
              altText={cardImage?.altText || product.name}
              aspectRatio={3 / 4}
              hideCaption={compactCard}
              frameless={compactCard}
              sharpBottom={compactCard}
              overrideToneHex={selectedColor ? resolveColorSwatch(selectedColor) : undefined}
            />
            {badgeText ? (
              <View style={[styles.cardBadge, { backgroundColor: badgeColor }]}>
                <Text style={[styles.cardBadgeText, { color: badgeTextColor }]}>{badgeText}</Text>
              </View>
            ) : fashionApi.isMockMode() && compactCard ? (
              <View style={styles.freeshipMiniTag}>
                <Text style={styles.freeshipText}>FREESHIP</Text>
              </View>
            ) : null}

            {fashionApi.isMockMode() && !compactCard ? (
              <View style={styles.freeshipPill}>
                <Text style={styles.freeshipText}>FREESHIP</Text>
              </View>
            ) : null}
          </View>
        </InteractiveCard>

        {/* Touch-friendly corner Quick View button visible on mobile & native */}
        {compactCard || Platform.OS !== 'web' ? (
          <Pressable
            onPress={() => onQuickView(selectedColor)}
            style={styles.touchQuickViewBtn}
            accessibilityRole="button"
            accessibilityLabel={`Xem nhanh ${product.name}`}
          >
            <Text style={styles.touchQuickViewIcon}>👁</Text>
          </Pressable>
        ) : null}

        {/* Quick actions at the lower edge leave the product photo open to click */}
        {!compactCard ? (
          <Animated.View
            pointerEvents={hovered ? 'box-none' : 'none'}
            style={[
              styles.hoverToolbar,
              {
                opacity: hoverAnim,
                transform: [
                  {
                    scale: hoverAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.9, 1],
                    }),
                  },
                ],
              },
            ]}
          >
            <HoverActionCircle
              icon="👁"
              label={`Xem nhanh ${product.name}`}
              onPress={() => onQuickView(selectedColor)}
            />
            <HoverActionCircle
              icon="＋"
              accent
              label={`Thêm nhanh ${product.name}`}
              onPress={() => onQuickAdd(selectedColor)}
            />
          </Animated.View>
        ) : null}
      </View>

      {/* Product meta, interactive multi-color swatches, price & quick-add action */}
      <View style={[styles.cardBody, compactCard && styles.cardBodyCompact]}>
        <Pressable accessibilityRole="button" accessibilityLabel={'Xem chi tiết ' + product.name} onPress={() => onOpenDetail(selectedColor)}>
          <Text
            style={[styles.cardTitle, compactCard && styles.cardTitleCompact]}
            numberOfLines={2}
          >
            {displayProductName(product.name)}
          </Text>
        </Pressable>

        {!compactCard ? (
          <View style={styles.cardSubMetaRow}>
            <Text style={styles.cardSizeSummary} numberOfLines={1}>
              {uniqueSizes.length ? 'Cỡ ' + uniqueSizes.join(', ') : 'Chưa có cỡ'}
            </Text>
            <Text style={styles.cardStockMini}>
              {totalStock > 0 ? `Còn ${totalStock}` : 'Hết hàng'}
            </Text>
          </View>
        ) : null}

        <View style={styles.swatchCircleRow}>
          {uniqueColors.map((clr) => {
            const active = selectedColor === clr;
            return (
              <Pressable
                key={clr}
                onPress={() => setSelectedColor(clr)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                hitSlop={4}
                style={[
                  styles.swatchCircleOuter,
                  compactCard && styles.swatchCircleOuterCompact,
                  active && styles.swatchCircleOuterActive,
                ]}
                accessibilityLabel={`Màu ${clr}`}
              >
                <View
                  style={[styles.swatchCircleInner, { backgroundColor: resolveColorSwatch(clr) }]}
                />
              </Pressable>
            );
          })}
          {selectedColor ? (
            <Text style={styles.selectedColorName}>{selectedColor}</Text>
          ) : null}
        </View>

        {compactCard ? (
          <View style={styles.mobilePriceRow}>
            <Text style={[styles.cardPrice, styles.cardPriceCompact]}>
              {formatVnd(displayPrice)}
            </Text>
            <Pressable
              onPress={() =>
                totalStock > 0 ? onQuickAdd(selectedColor) : onOpenDetail(selectedColor)
              }
              disabled={busy}
              style={[
                styles.mobilePlusAddBtn,
                totalStock === 0 && styles.mobilePlusAddDisabled,
                busy && { opacity: 0.5 },
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Thêm ${product.name} vào giỏ`}
            >
              <Text style={styles.mobilePlusAddText}>{totalStock > 0 ? '＋' : '›'}</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={styles.cardPrice}>{formatVnd(displayPrice)}</Text>
        )}
      </View>

      {!compactCard ? (
        <EditorialButton
          label={totalStock > 0 ? 'Thêm vào giỏ' : 'Xem chi tiết'}
          onPress={() => (totalStock > 0 ? onQuickAdd(selectedColor) : onOpenDetail(selectedColor))}
          loading={busy}
          compact
          style={styles.cardCtaBtn}
        />
      ) : null}
    </View>
  );
}

/** Circular hover action button that scales up smoothly on pointer hover. */
function HoverActionCircle({
  icon,
  label,
  accent = false,
  onPress,
}: {
  icon: string;
  label: string;
  accent?: boolean;
  onPress: () => void;
}): React.ReactElement {
  const scale = useRef(new Animated.Value(1)).current;

  /** Spring enlarge icon on hover. */
  const handleHoverIn = () => {
    Animated.spring(scale, {
      toValue: 1.18,
      friction: 6,
      tension: 200,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  /** Restore resting scale on hover leave. */
  const handleHoverOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      friction: 6,
      tension: 200,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        onPress={onPress}
        onHoverIn={handleHoverIn}
        onHoverOut={handleHoverOut}
        style={[styles.hoverCircleBtn, accent && styles.hoverCircleAccent, shadows.lifted]}
        accessibilityLabel={label}
      >
        <Text style={[styles.hoverIconText, accent && { color: '#FFFFFF' }]}>{icon}</Text>
      </Pressable>
    </Animated.View>
  );
}

/** Pill-shaped filter chip with hover tint and optional color swatch dot. */
function FilterChip({
  label,
  active,
  swatch,
  onPress,
}: {
  label: string;
  active: boolean;
  swatch?: string;
  onPress: () => void;
}): React.ReactElement {
  const [hovered, setHovered] = useState(false);

  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[
        styles.chip,
        hovered && !active && styles.chipHovered,
        active && styles.chipActive,
      ]}
      accessibilityRole="button"
    >
      {swatch ? <View style={[styles.swatchDot, { backgroundColor: swatch }]} /> : null}
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

/** Removable active filter summary pill shown above the product grid. */
function ActiveFilterTag({
  label,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
}): React.ReactElement {
  return (
    <Pressable onPress={onRemove} style={styles.activeTag}>
      <Text style={styles.activeTagText}>{label} ✕</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  homeProductGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.md },
  offerSection: { borderRadius: radius.lg, backgroundColor: '#faf2e8', padding: spacing.lg, gap: spacing.md },
  offerNote: { fontSize: 13, color: '#684e3f' },
  collectionCard: { borderRadius: radius.md, padding: spacing.sm, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  collectionCopy: { flex: 1, gap: spacing.sm, padding: spacing.sm },
  collectionTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  collectionPhoto: { width: '38%', borderRadius: radius.xs, overflow: 'hidden' },

  pageRoot: {
    flex: 1,
    backgroundColor: colors.canvas,
    position: 'relative',
  },
  pageRootDesktop: {
    flexDirection: 'row',
    overflow: 'hidden',
  },
  container: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  content: {
    padding: spacing.xl,
    width: '100%',
    gap: spacing.xl,
    paddingBottom: spacing.xxxl,
  },
  contentMobile: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  productsBanner: {
    backgroundColor: '#163D29',
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.md,
    alignItems: 'center',
  },
  productsBannerMobile: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  productsBannerTitle: {
    fontFamily: typography.serif,
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  productsBannerTitleMobile: {
    fontSize: 22,
  },
  breadcrumbBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  breadcrumbLink: {
    fontFamily: typography.sans,
    fontSize: 13,
    color: '#DDF3E8',
    fontWeight: '600',
  },
  breadcrumbSep: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 13,
  },
  breadcrumbCurrent: {
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.amber,
    fontWeight: '700',
  },
  circleCatScrollContent: {
    paddingHorizontal: spacing.xs,
  },
  circleCatRow: {
    flexDirection: 'row',
    gap: spacing.lg,
    paddingTop: spacing.xs,
  },
  circleCatItem: {
    alignItems: 'center',
    gap: 6,
    width: 96,
  },
  circleCatItemMobile: {
    width: 78,
  },
  circleCatRing: {
    width: 78,
    height: 78,
    borderRadius: 99,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
    padding: 3,
  },
  circleCatRingMobile: {
    width: 62,
    height: 62,
  },
  circleCatRingActive: {
    borderColor: colors.amber,
  },
  circleCatAll: {
    fontFamily: typography.sans,
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  circleCatLabel: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  mintHero: {
    backgroundColor: colors.mintHero,
    borderRadius: radius.lg,
    padding: spacing.xxl,
    flexDirection: 'row',
    gap: spacing.xl,
    alignItems: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  mintHeroMobile: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  mintCircleBg: {
    position: 'absolute',
    width: 420,
    height: 420,
    borderRadius: 999,
    backgroundColor: colors.mintHeroAccent,
    right: -80,
    top: -110,
    opacity: 0.75,
  },
  mintHeroCopy: {
    flex: 1.5,
    gap: spacing.md,
    zIndex: 2,
  },
  mintHeroVisual: {
    width: 195,
    zIndex: 2,
  },
  mintHeroTitle: {
    fontFamily: typography.serif,
    fontSize: 34,
    fontWeight: '800',
    lineHeight: 42,
    color: colors.ink,
  },
  mintHeroTitleMobile: {
    fontSize: 24,
    lineHeight: 31,
  },
  mintHeroSubtitle: {
    fontFamily: typography.sans,
    fontSize: 15,
    lineHeight: 22,
    color: '#3E4C46',
    maxWidth: 620,
  },
  mintHeroSubtitleMobile: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  heroActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  sectionBlock: {
    gap: spacing.md,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  carouselHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  arrowGroup: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  arrowBtn: {
    width: 34,
    height: 34,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowText: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
    lineHeight: 20,
  },
  sectionHeading: {
    fontFamily: typography.serif,
    fontSize: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  sectionLink: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
  },
  catStripRow: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingVertical: 2,
  },
  catSpotlightCard: {
    width: 156,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    alignItems: 'center',
    gap: 6,
  },
  catSpotlightCardMobile: {
    width: 82,
    backgroundColor: 'transparent',
    borderWidth: 0,
    padding: 0,
    gap: 6,
  },
  catIconBox: {
    width: '100%',
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  catIconBoxMobile: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#ECEEEB',
  },
  catIconBoxMobileActive: {
    borderColor: colors.accent,
    borderWidth: 2,
  },
  catSpotlightActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  catSpotlightTitle: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  catSpotlightTitleMobile: {
    fontSize: 11.5,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 15,
  },
  catSpotlightCount: {
    fontFamily: typography.sans,
    fontSize: 11,
    color: colors.muted,
  },
  toolbarCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  toolbarCardMobile: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 2,
    gap: spacing.sm,
  },
  toolbarTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  toolbarMeta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  allProductsTitle: {
    fontFamily: typography.sans,
    fontSize: 16,
    fontWeight: '800',
    color: colors.ink,
  },
  allProductsTitleMobile: {
    fontFamily: typography.serif,
    fontSize: 19,
    fontWeight: '700',
  },
  mobileSortStrip: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: 2,
  },
  resultCount: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '500',
    color: colors.muted,
  },
  toolbarRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  toggleSidebarBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.accent,
    backgroundColor: colors.surface,
  },
  toggleSidebarBtnActive: {
    backgroundColor: colors.accentSoft,
  },
  toggleSidebarText: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
  },
  activeFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  activeTag: {
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: '#BEE4CE',
  },
  activeTagText: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
  },
  desktopDockedSidebar: {
    backgroundColor: colors.surfaceSoft,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  dockedSidebarScroll: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  edgeReopenHandle: {
    position: 'absolute',
    right: 0,
    top: '42%',
    backgroundColor: colors.accent,
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderTopLeftRadius: radius.md,
    borderBottomLeftRadius: radius.md,
    alignItems: 'center',
    gap: 4,
    zIndex: 30,
  },
  edgeHandleArrow: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: 20,
  },
  edgeHandleText: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  edgeHandleBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 99,
    backgroundColor: colors.amber,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  edgeHandleBadgeText: {
    fontFamily: typography.sans,
    fontSize: 10,
    fontWeight: '800',
    color: colors.amberInk,
  },
  mobileFilterFab: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.pill,
    zIndex: 30,
  },
  mobileFilterFabText: {
    fontFamily: typography.sans,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sidebarBody: {
    gap: spacing.md,
  },
  sidebarTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sidebarTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  sidebarMainHeading: {
    fontFamily: typography.sans,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  countBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 99,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  countBadgeText: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  closeSidebarBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
  },
  closeSidebarText: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '600',
    color: colors.muted,
  },
  sidebarBox: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  sidebarBoxHeader: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  sidebarBoxHeaderText: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  sidebarBoxContent: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  catTreeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.xs,
  },
  catTreeRowActive: {
    backgroundColor: colors.accentSoft,
  },
  catTreeText: {
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    fontWeight: '500',
  },
  catTreeTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  catTreePlus: {
    fontFamily: typography.sans,
    fontSize: 15,
    fontWeight: '600',
    color: colors.muted,
  },
  sidebarDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  searchInput: {
    flex: 1,
    minHeight: 40,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingRight: 32,
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    backgroundColor: colors.surfaceSoft,
  },
  clearInputBtn: {
    position: 'absolute',
    right: 10,
    width: 24,
    height: 24,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearInputText: {
    fontSize: 12,
    color: colors.muted,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipHovered: {
    backgroundColor: colors.surfaceSoft,
    borderColor: colors.borderStrong,
  },
  chipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  chipText: {
    fontFamily: typography.sans,
    fontSize: 12,
    color: colors.ink,
  },
  chipTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  subLabel: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: 0.4,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.lg,
  },
  gridMobile: {
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  skeletonCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardWrap: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
    justifyContent: 'space-between',
    position: 'relative',
  },
  cardWrapCompact: {
    padding: 0,
    gap: 0,
    borderColor: '#EAECE9',
    overflow: 'hidden',
  },
  touchQuickViewBtn: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 30,
    height: 30,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
  touchQuickViewIcon: {
    fontSize: 13,
    color: colors.ink,
  },
  cardArtContainer: {
    position: 'relative',
  },
  card: {
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  cardArtWrap: {
    position: 'relative',
  },
  cardBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  cardBadgeText: {
    fontFamily: typography.sans,
    fontSize: 10.5,
    fontWeight: '700',
  },
  freeshipPill: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: 'rgba(14, 138, 68, 0.9)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  freeshipMiniTag: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: 'rgba(14, 138, 68, 0.88)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.xs,
  },
  freeshipText: {
    fontFamily: typography.sans,
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  hoverToolbar: {
    position: 'absolute',
    bottom: spacing.sm,
    right: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    zIndex: 10,
  },
  hoverCircleBtn: {
    width: 48,
    height: 48,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hoverCircleAccent: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  hoverIconText: {
    fontSize: 21,
    color: colors.ink,
    fontWeight: '700',
  },
  cardBody: {
    gap: 5,
    paddingHorizontal: 2,
  },
  cardBodyCompact: {
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 6,
  },
  cardTitle: {
    fontFamily: typography.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
    minHeight: 38,
  },
  cardTitleCompact: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
    minHeight: 36,
  },
  cardSubMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardSizeSummary: {
    fontFamily: typography.sans,
    fontSize: 11,
    color: colors.muted,
  },
  cardStockMini: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '600',
    color: colors.accent,
  },
  swatchCircleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginVertical: 2,
  },
  swatchCircleOuter: {
    width: 30,
    height: 30,
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchCircleOuterCompact: {
    width: 26,
    height: 26,
    padding: 2,
  },
  swatchCircleOuterActive: {
    borderColor: colors.accent,
    borderWidth: 2,
  },
  swatchCircleInner: {
    width: '100%',
    height: '100%',
    borderRadius: 99,
  },
  selectedColorName: {
    fontFamily: typography.sans,
    fontSize: 11,
    color: colors.muted,
    marginLeft: 2,
  },
  cardPrice: {
    fontFamily: typography.sans,
    fontSize: 16,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  cardPriceCompact: {
    fontSize: 15,
  },
  mobilePriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  mobilePlusAddBtn: {
    width: 28,
    height: 28,
    borderRadius: 99,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: '#BEE4CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mobilePlusAddDisabled: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
  },
  mobilePlusAddText: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.accent,
    lineHeight: 16,
  },
  cardCtaBtn: {
    width: '100%',
  },
  swatchDot: {
    width: 10,
    height: 10,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  loadMoreWrap: {
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  drawerOverlay: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  drawerBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(23, 22, 27, 0.36)',
  },
  mobileDrawer: {
    width: '86%',
    maxWidth: 340,
    height: '100%',
    backgroundColor: colors.surfaceSoft,
    padding: spacing.lg,
    borderTopLeftRadius: radius.lg,
    borderBottomLeftRadius: radius.lg,
  },
});
