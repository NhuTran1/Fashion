import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { ProductSpinViewer } from '../../components/ProductSpinViewer';
import { SizeAdvice } from '../../components/SizeAdvice';
import { FadeSlideIn } from '../../components/Motion';
import {
  EditorialButton,
  GarmentArtwork,
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
import { demoOfferPrice } from '../../mock/demoMerchandising';
import { useApp } from '../../state/AppContext';
import {
  colors,
  radius,
  resolveColorSwatch,
  shadows,
  spacing,
  typography,
} from '../../theme/tokens';
import { ApiClientError, EntityId, Product, Review, TryOnConfig, Variant } from '../../types/api';
import { productAngleImages, productSpinFrames } from '../../utils/product-images';
import { tryOnStatusMessage } from '../../utils/tryon-readiness';
import { displayProductName, formatDateTime, formatVnd } from '../../utils/format';

/** Product detail screen with rounded gallery thumbnails, tactile pill selectors, and smooth reveals. */
export function ProductDetailScreen({
  productId,
  initialColor,
  initialVariantId,
}: {
  productId: EntityId;
  initialColor?: string;
  initialVariantId?: EntityId;
}): React.ReactElement {
  const { user, navigate, goBack, refreshCart, handleApiError, showToast, rememberViewed, demoOffers } = useApp();
  const { width, height } = useWindowDimensions();

  const [product, setProduct] = useState<Product | null>(null);
  const [productLoading, setProductLoading] = useState<boolean>(true);
  const [productError, setProductError] = useState<string | null>(null);
  const [isNotFound, setIsNotFound] = useState<boolean>(false);

  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewPage, setReviewPage] = useState(1);
  const [reviewsTotal, setReviewsTotal] = useState<number>(0);
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(true);
  const [reviewsError, setReviewsError] = useState<string | null>(null);

  const [selectedImageId, setSelectedImageId] = useState<EntityId>();
  const [showFullImage, setShowFullImage] = useState(false);
  const [showSpin, setShowSpin] = useState(false);
  const [related, setRelated] = useState<Product[]>([]);
  const [saved, setSaved] = useState<boolean>();
  const [savingFavorite, setSavingFavorite] = useState(false);
  const [favoriteError, setFavoriteError] = useState<string>();
  const wishlistEnabled = user?.role === 'CUSTOMER' && !fashionApi.isMockMode();
  const [selectedSize, setSelectedSize] = useState<string>('');
  const [selectedColor, setSelectedColor] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);
  const [addingToCart, setAddingToCart] = useState<boolean>(false);
  const [cartActionError, setCartActionError] = useState<string | null>(null);
  const [tryOnConfig, setTryOnConfig] = useState<TryOnConfig | null>(null);

  const gallery = useMemo(
    () => productAngleImages(product?.images ?? [], selectedColor),
    [product?.images, selectedColor],
  );
  const spinFrames = useMemo(() => productSpinFrames(
    product?.images ?? [],
    selectedColor,
    new Set(product?.variants.map(({ color }) => color)).size === 1,
  ), [product, selectedColor]);
  const activeAngle = Math.max(0, gallery.findIndex((image) => image.id === selectedImageId));
  /** Chuyển sang góc liền kề, quay lại đầu khi hết ảnh. */
  const shiftAngle = useCallback((step: number) => {
    if (gallery.length < 2) return;
    setSelectedImageId((current) => {
      const index = Math.max(0, gallery.findIndex((image) => image.id === current));
      return gallery[(index + step + gallery.length) % gallery.length].id;
    });
  }, [gallery]);
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) =>
      gallery.length > 1 && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3,
    onPanResponderRelease: (_, { dx }) => {
      if (Math.abs(dx) > 35) shiftAngle(dx < 0 ? 1 : -1);
    },
  }), [gallery.length, shiftAngle]);

  /** Load ACTIVE product detail and pre-select an available variant. */
  const loadProduct = useCallback(async () => {
    setProductLoading(true);
    setProductError(null);
    setIsNotFound(false);
    try {
      const data = await fashionApi.getProduct(productId);
      setProduct(data);
      rememberViewed(data);
      setShowSpin(false);
      const colorPreferred = initialColor
        ? data.variants.find((v) => v.color === initialColor && v.stockQuantity > 0) ??
          data.variants.find((v) => v.color === initialColor)
        : undefined;
      const firstAvailable =
        data.variants.find((v) => v.id === initialVariantId && v.stockQuantity > 0) ??
        colorPreferred ?? data.variants.find((v) => v.stockQuantity > 0) ?? data.variants[0];
      if (firstAvailable) {
        setSelectedImageId(undefined);
        setSelectedSize(firstAvailable.size);
        setSelectedColor(firstAvailable.color);
      }
      setQuantity(1);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        setIsNotFound(true);
      }
      setProductError(handleApiError(err, 'Không thể tải chi tiết sản phẩm.'));
    } finally {
      setProductLoading(false);
    }
  }, [handleApiError, initialColor, initialVariantId, productId, rememberViewed]);

  /** Load public VISIBLE reviews independently from product detail. */
  const loadReviews = useCallback(async (page = 1) => {
    setReviewsLoading(true);
    setReviewsError(null);
    try {
      const res = await fashionApi.listProductReviews(productId, page, 20);
      setReviews((old) => page === 1 ? res.items : [...old, ...res.items]);
      setReviewPage(page);
      setReviewsTotal(res.total);
    } catch (err) {
      setReviewsError(handleApiError(err, 'Không thể tải danh sách đánh giá.'));
    } finally {
      setReviewsLoading(false);
    }
  }, [handleApiError, productId]);

  useEffect(() => {
    void loadProduct();
    void loadReviews();
    void fashionApi
      .getTryOnConfig()
      .then((cfg) => setTryOnConfig(cfg))
      .catch(() => setTryOnConfig(null));
  }, [loadProduct, loadReviews]);

  const categoryId = product?.categoryId;
  useEffect(() => {
    if (!categoryId) return;
    let active = true;
    void fashionApi.listProducts({ categoryId, pageSize: 5 })
      .then(({ items }) => {
        if (active) setRelated(items.filter((item) => item.id !== productId).slice(0, 4));
      })
      .catch(() => { if (active) setRelated([]); });
    return () => { active = false; };
  }, [categoryId, productId]);

  /** Đọc trạng thái lưu tại tài khoản hiện tại khi mở trang. */
  const loadFavorite = useCallback(async () => {
    setFavoriteError(undefined);
    try {
      setSaved(await fashionApi.getWishlistItem(productId));
    } catch (err) {
      setFavoriteError(handleApiError(err, 'Không tải được trạng thái yêu thích.'));
    }
  }, [handleApiError, productId]);

  useEffect(() => {
    if (wishlistEnabled) void loadFavorite();
    else setSaved(undefined);
  }, [loadFavorite, wishlistEnabled, user?.id]);

  /** Cập nhật nút yêu thích sau khi API đã xác nhận lưu. */
  const toggleFavorite = async () => {
    if (saved === undefined) {
      await loadFavorite();
      return;
    }
    setSavingFavorite(true);
    setFavoriteError(undefined);
    try {
      await fashionApi.setWishlistItem(productId, !saved);
      setSaved(!saved);
      showToast('success', saved ? 'Đã bỏ yêu thích.' : 'Đã lưu vào danh sách yêu thích.');
    } catch (err) {
      setFavoriteError(handleApiError(err, 'Không thể cập nhật danh sách yêu thích.'));
    } finally {
      setSavingFavorite(false);
    }
  };

  const sizes = useMemo(
    () => (product ? Array.from(new Set(product.variants.map((v) => v.size))) : []),
    [product],
  );
  const colorList = useMemo(
    () => (product ? Array.from(new Set(product.variants.map((v) => v.color))) : []),
    [product],
  );

  const selectedVariant: Variant | undefined = useMemo(() => {
    if (!product) return undefined;
    return product.variants.find((v) => v.size === selectedSize && v.color === selectedColor);
  }, [product, selectedColor, selectedSize]);

  /** Check whether a given size has any variant with positive stock. */
  const isSizeAvailable = (sz: string): boolean => {
    if (!product) return false;
    return product.variants.some((v) => v.size === sz && v.stockQuantity > 0);
  };

  /** Add selected variant to Customer cart; redirects Guest to login or reloads on OUT_OF_STOCK. */
  const handleAddToCart = async () => {
    setCartActionError(null);
    if (!user) {
      showToast('info', 'Vui lòng đăng nhập tài khoản Khách hàng để thêm vào giỏ.');
      navigate({ name: 'auth', mode: 'login' });
      return;
    }
    if (user.role !== 'CUSTOMER') {
      setCartActionError('Tài khoản Quản trị/Nhân viên không dùng giỏ hàng mua sắm.');
      return;
    }
    if (!selectedVariant || selectedVariant.stockQuantity <= 0) {
      setCartActionError('Biến thể đang hết hàng, vui lòng chọn size hoặc màu khác.');
      return;
    }

    setAddingToCart(true);
    try {
      await fashionApi.addCartItem({ variantId: selectedVariant.id, quantity });
      await refreshCart();
      showToast(
        'success',
        `Đã thêm ${quantity} × ${product?.name} (${selectedVariant.size}/${selectedVariant.color}) vào giỏ.`,
      );
    } catch (err) {
      const msg = handleApiError(err, 'Không thể thêm vào giỏ hàng.');
      setCartActionError(msg);
      if (err instanceof ApiClientError && err.code === 'OUT_OF_STOCK') {
        await loadProduct();
      }
    } finally {
      setAddingToCart(false);
    }
  };

  if (productLoading) {
    return (
      <View style={styles.pagePad}>
        <StateCard kind="loading" title="Đang tải chi tiết sản phẩm..." />
      </View>
    );
  }

  if (productError || !product) {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="error"
          title={isNotFound ? 'Sản phẩm không tồn tại (404)' : 'Lỗi tải sản phẩm'}
          message={productError || 'Không tìm thấy sản phẩm.'}
          actionLabel={isNotFound ? 'Quay lại catalog' : 'Thử lại'}
          onAction={() => (isNotFound ? navigate({ name: 'catalog' }) : void loadProduct())}
        />
      </View>
    );
  }

  const isWide = width >= 840;
  const isCompact = width < 640;
  const activeImage = gallery[activeAngle];
  const angleControls = gallery.length > 1 ? (
    <View style={styles.angleControls}>
      <EditorialButton label="Góc trước" variant="secondary" compact onPress={() => shiftAngle(-1)} />
      <Text accessibilityLiveRegion="polite" style={{ color: colors.ink }}>
        {activeAngle + 1}/{gallery.length} · {activeImage.altText.split('|')[0].trim()}
      </Text>
      <EditorialButton label="Góc tiếp theo" variant="secondary" compact onPress={() => shiftAngle(1)} />
    </View>
  ) : null;
  const demoOffer = selectedVariant && selectedVariant.stockQuantity > 0
    ? demoOffers.find(({ sku }) => sku === selectedVariant.sku) : undefined;
  const outOfStock = !selectedVariant || selectedVariant.stockQuantity <= 0;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, isCompact && styles.contentMobile]}
    >
      <View style={styles.breadcrumbRow}>
        <EditorialButton label="Quay lại" variant="secondary" compact onPress={goBack} />
      </View>

      <FadeSlideIn distance={14}>
        <View
          style={[
            styles.detailLayout,
            isCompact && styles.detailLayoutMobile,
            shadows.card,
            isWide && styles.detailLayoutWide,
          ]}
        >
          {/* Left column: Image gallery */}
          <View style={[styles.galleryCol, isWide && { width: 440, maxWidth: '46%' }]}>
            <View style={styles.spinEntry}>
              <EditorialButton label="Xem 360°" variant="secondary" compact onPress={() => setShowSpin(true)} />
              {!spinFrames.length ? <Text style={styles.spinHint}>Màu này chưa có đủ ảnh 360°</Text> : null}
            </View>
            <View style={shadows.soft} {...swipe.panHandlers}>
              <GarmentArtwork
                uri={activeImage?.url}
                altText={activeImage?.altText || product.name}
                aspectRatio={isWide ? 3 / 4 : undefined}
                height={isWide ? undefined : 290}
              />
            </View>
            {angleControls}
            {activeImage ? (
              <EditorialButton label="Phóng to ảnh" variant="ghost" compact onPress={() => setShowFullImage(true)} />
            ) : null}
            {gallery.length > 1 ? (
              <View style={styles.thumbRow}>
                {gallery.map((img) => (
                  <Pressable
                    key={img.id}
                    accessibilityRole="button"
                    accessibilityLabel={img.altText}
                    onPress={() => setSelectedImageId(img.id)}
                    style={[styles.thumbBox, img.id === activeImage?.id && styles.thumbBoxActive]}
                  >
                    <GarmentArtwork uri={img.url} altText={img.altText} height={58} hideCaption />
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>

          {/* Right column: Variant matrix, stock, CTA, honest AI feature flag notice */}
          <View style={[styles.infoCol, isWide && { flex: 1.1 }]}>
            <Text style={[styles.productTitle, isCompact && styles.productTitleMobile]}>
              {displayProductName(product.name)}
            </Text>
            <View style={styles.priceRow}>
              <Text style={styles.priceText}>
                {selectedVariant ? formatVnd(selectedVariant.price) : 'Chọn biến thể'}
              </Text>
              {selectedVariant ? (
                <StatusBadge
                  label={
                    selectedVariant.stockQuantity > 0
                      ? `Còn ${selectedVariant.stockQuantity} · Mã ${selectedVariant.sku}`
                      : `Hết hàng · Mã ${selectedVariant.sku}`
                  }
                  tone={selectedVariant.stockQuantity === 0 ? 'danger' : selectedVariant.stockQuantity <= 5 ? 'warning' : 'success'}
                />
              ) : (
                <StatusBadge label="Chưa có cỡ này cho màu đã chọn" tone="warning" />
              )}
            </View>
            {selectedVariant && demoOffer ? <View style={{ backgroundColor: '#faf2e8', borderRadius: radius.sm, padding: spacing.md, gap: 4 }}>
              <Text style={{ color: '#843b2d', fontWeight: '800' }}>
                Ưu đãi demo {demoOffer.code} · −{demoOffer.percent}% · {formatVnd(demoOfferPrice(selectedVariant, demoOffer))}
              </Text>
              <Text style={{ color: '#684e3f' }}>Giá minh họa cho màu và cỡ đang chọn. Giỏ hàng tính giá niêm yết.</Text>
            </View> : null}

            <Text style={styles.description}>{product.description.replace(/ Hình ảnh kết xuất 3D dành cho catalog demo\./g, ' Ảnh minh họa sản phẩm.')}</Text>
            {product.material ? <Text style={styles.description}>Chất liệu · {product.material}</Text> : null}
            {product.careInstructions ? (
              <View style={styles.selectorBlock}>
                <Text style={styles.selectorLabel}>Bảo quản</Text>
                <Text style={styles.description}>{product.careInstructions}</Text>
              </View>
            ) : null}

            <View style={styles.selectorBlock}>
              <Text style={styles.selectorLabel}>Kích cỡ</Text>
              <View style={styles.optionRow}>
                {sizes.map((sz) => {
                  const active = selectedSize === sz;
                  const available = isSizeAvailable(sz);
                  return (
                    <Pressable
                      key={sz}
                      onPress={() => {
                        setSelectedSize(sz);
                        const directMatch = product.variants.find(
                          (v) => v.size === sz && v.color === selectedColor,
                        );
                        if (!directMatch) {
                          const fallback = product.variants.find((v) => v.size === sz);
                          if (fallback) {
                            setSelectedColor(fallback.color);
                            setSelectedImageId(undefined);
                          }
                        }
                        setQuantity(1);
                      }}
                      style={[
                        styles.optionBtn,
                        active && styles.optionBtnActive,
                        !available && styles.optionBtnOos,
                      ]}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          active && styles.optionTextActive,
                          !available && styles.optionTextOos,
                        ]}
                      >
                        {sz}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {product.sizeGuide ? (
              <View style={styles.selectorBlock}>
                <Text style={styles.selectorLabel}>Bảng số đo theo size</Text>
                <Text style={styles.description}>{product.sizeGuide}</Text>
                {!fashionApi.isMockMode() ? <SizeAdvice productId={product.id} onSelectSize={(size) => {
                  const variant = product.variants.find((item) => item.size === size && item.color === selectedColor && item.stockQuantity > 0)
                    ?? product.variants.find((item) => item.size === size && item.stockQuantity > 0);
                  if (variant) {
                    setSelectedSize(variant.size);
                    setSelectedColor(variant.color);
                    setSelectedImageId(undefined);
                    setQuantity(1);
                  }
                }} /> : null}

              </View>
            ) : null}

            <View style={styles.selectorBlock}>
              <Text style={styles.selectorLabel}>Màu sắc</Text>
              <View style={styles.optionRow}>
                {colorList.map((clr) => {
                  const active = selectedColor === clr;
                  const variantsForColor = product.variants.filter(({ color }) => color === clr);
                  const available = variantsForColor.some(({ stockQuantity }) => stockQuantity > 0);
                  const variantForColor = variantsForColor.find(({ size, stockQuantity }) => size === selectedSize && stockQuantity > 0)
                    ?? variantsForColor.find(({ stockQuantity }) => stockQuantity > 0)
                    ?? variantsForColor.find(({ size }) => size === selectedSize)
                    ?? variantsForColor[0];
                  return (
                    <Pressable
                      key={clr}
                      accessibilityRole="button"
                      accessibilityLabel={`Màu ${clr}`}
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        setSelectedColor(clr);
                        setSelectedSize(variantForColor.size);
                        setSelectedImageId(undefined);
                        setQuantity(1);
                      }}
                      style={[
                        styles.optionBtn,
                        styles.colorOptionBtn,
                        active && styles.optionBtnActive,
                        !available && styles.optionBtnOos,
                      ]}
                    >
                      <View
                        style={[
                          styles.swatchDot,
                          { backgroundColor: resolveColorSwatch(clr) },
                        ]}
                      />
                      <Text
                        style={[
                          styles.optionText,
                          active && styles.optionTextActive,
                          !available && styles.optionTextOos,
                        ]}
                      >
                        {clr}
                        {!available ? ' (Hết hàng)' : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.qtyRow}>
              <Text style={styles.selectorLabel}>Số lượng</Text>
              <View style={styles.stepper}>
                <Pressable
                  onPress={() => setQuantity((q) => Math.max(1, q - 1))}
                  style={styles.stepBtn}
                >
                  <Text style={styles.stepText}>-</Text>
                </Pressable>
                <Text style={styles.qtyValue}>{quantity}</Text>
                <Pressable
                  onPress={() =>
                    setQuantity((q) =>
                      Math.min(Math.max(1, selectedVariant?.stockQuantity ?? 1), q + 1),
                    )
                  }
                  style={styles.stepBtn}
                >
                  <Text style={styles.stepText}>+</Text>
                </Pressable>
              </View>
            </View>

            {cartActionError ? (
              <View style={styles.inlineError}>
                <Text style={styles.inlineErrorText}>{cartActionError}</Text>
              </View>
            ) : null}

            <View style={styles.ctaGroup}>
              <EditorialButton
                label={
                  !user
                    ? 'Đăng nhập để thêm vào giỏ'
                    : outOfStock
                      ? 'Biến thể hết hàng'
                      : 'Thêm vào giỏ hàng'
                }
                onPress={() => void handleAddToCart()}
                loading={addingToCart}
                disabled={Boolean(user && outOfStock)}
              />
              {wishlistEnabled ? (
                <EditorialButton
                  label={saved ? 'Bỏ yêu thích' : favoriteError && saved === undefined ? 'Tải lại trạng thái yêu thích' : 'Lưu yêu thích'}
                  variant="secondary"
                  loading={savingFavorite || (saved === undefined && !favoriteError)}
                  onPress={() => void toggleFavorite()}
                />
              ) : null}
              {favoriteError ? <Text style={styles.inlineErrorText} accessibilityRole="alert">{favoriteError}</Text> : null}
              {user?.role === 'CUSTOMER' ? (
                <EditorialButton
                  label="Mở giỏ hàng"
                  variant="secondary"
                  onPress={() => navigate({ name: 'cart' })}
                />
              ) : null}
            </View>

            {/* AC-14: AI Try-On Studio entry (enabled when TRYON_ENABLED=true, or Studio UI preview in Mock) */}
            <View style={styles.aiNotice}>
              <Text style={styles.aiNoticeTitle}>Phòng Thử Đồ AI</Text>
              <Text style={styles.aiNoticeBody}>{tryOnStatusMessage(tryOnConfig)}</Text>
              <EditorialButton
                label={tryOnConfig?.enabled ? 'Thử đồ AI với ảnh của bạn' : 'Xem trạng thái phòng thử'}
                variant="secondary"
                compact
                onPress={() => navigate({
                  name: 'tryon',
                  productId: product.id,
                  variantId: selectedVariant?.id,
                  initialColor: selectedColor || undefined,
                })}
                style={{ marginTop: spacing.xs, alignSelf: 'flex-start' }}
              />
            </View>
          </View>
        </View>
      </FadeSlideIn>

      {/* Independent Reviews Panel */}
      <FadeSlideIn delay={90} distance={14}>
        <View style={[styles.reviewsPanel, shadows.card]}>
          <View style={styles.reviewsHeader}>
            <Text style={styles.sectionTitle}>Đánh giá từ khách đã mua ({reviewsTotal})</Text>
          </View>

          {reviewsLoading ? (
            <StateCard kind="loading" title="Đang tải đánh giá sản phẩm..." />
          ) : reviewsError ? (
            <StateCard
              kind="error"
              title="Lỗi tải đánh giá"
              message={reviewsError}
              actionLabel="Thử lại"
              onAction={() => void loadReviews()}
            />
          ) : reviews.length === 0 ? (
            <StateCard
              kind="empty"
              title="Chưa có đánh giá công khai"
              message="Khách hàng sau khi nhận đơn thành công có thể gửi đánh giá 1–5 sao tại chi tiết đơn hàng."
            />
          ) : (
            <View style={styles.reviewList}>
              {reviews.map((rev) => (
                <View key={rev.id} style={styles.reviewItem}>
                  <View style={styles.reviewTop}>
                    <Text style={styles.reviewStars}>
                      {'★'.repeat(rev.rating)}
                      {'☆'.repeat(5 - rev.rating)} ({rev.rating}/5)
                    </Text>
                    <Text style={styles.reviewDate}>{formatDateTime(rev.createdAt)}</Text>
                  </View>
                  <Text style={styles.reviewContent}>{rev.content}</Text>
                </View>
              ))}
              {reviews.length < reviewsTotal ? <EditorialButton label="Xem thêm đánh giá" variant="secondary" compact
                onPress={() => void loadReviews(reviewPage + 1)} /> : null}
            </View>
          )}
        </View>
      </FadeSlideIn>
      {product.slug.startsWith('demo-fashion-') ? <View style={styles.reviewsPanel}>
        <Text style={styles.sectionTitle}>Đánh giá mẫu</Text>
        <Text style={styles.reviewDate}>Nội dung minh họa cách hiển thị đánh giá.</Text>
        {[
          { stars: 5, content: 'Màu gần với ảnh. Mình chọn cỡ theo bảng số đo và thấy vừa.' },
          { stars: 4, content: 'Đường may gọn, chất vải dễ chịu. Mình thích mặc rộng nên chọn lớn hơn một cỡ.' },
          { stars: 4, content: 'Mẫu dễ phối với đồ có sẵn. Nên xem kỹ ảnh các góc trước khi chọn màu.' },
        ].map(({ stars, content }) => <View key={content} style={styles.reviewItem}>
          <Text style={styles.reviewStars}>{'★'.repeat(stars)}{'☆'.repeat(5 - stars)} ({stars}/5)</Text>
          <Text style={styles.reviewContent}>{content}</Text>
        </View>)}
      </View> : null}
      {related.length ? (
        <View style={styles.reviewsPanel}>
          <Text style={styles.sectionTitle}>Sản phẩm cùng danh mục</Text>
          <View style={styles.optionRow}>
            {related.map((item) => (
              <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.name}
                onPress={() => navigate({ name: 'product', productId: item.id })}
                style={{ width: 138, gap: spacing.xs }}>
                <GarmentArtwork uri={item.images[0]?.url} altText={item.name} height={156} />
                <Text style={styles.selectorLabel} numberOfLines={2}>{item.name}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {showSpin ? (
        <ProductSpinViewer key={selectedColor} frames={spinFrames} color={selectedColor}
          onClose={() => setShowSpin(false)} />
      ) : null}
      <Modal visible={showFullImage && Boolean(activeImage)} transparent animationType="fade"
        onRequestClose={() => setShowFullImage(false)}>
        <View style={{ flex: 1, justifyContent: 'center', padding: spacing.md, backgroundColor: 'rgba(0,0,0,0.72)' }}>
          <View style={{ width: '100%', maxWidth: 900, alignSelf: 'center', gap: spacing.sm }}>
            <View {...swipe.panHandlers}>
              <GarmentArtwork uri={activeImage?.url} altText={activeImage?.altText || product.name}
                height={Math.min(height * 0.65, 800)} fit="contain" />
            </View>
            {angleControls}
            <EditorialButton label="Đóng ảnh" variant="secondary" onPress={() => setShowFullImage(false)} />
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.canvas },
  pagePad: { padding: spacing.lg, maxWidth: 960, width: '100%', alignSelf: 'center' },
  content: {
    padding: spacing.xl,
    width: '100%',
    gap: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  contentMobile: {
    padding: spacing.md,
    gap: spacing.md,
    paddingBottom: 72,
  },
  angleControls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs, backgroundColor: colors.surface, borderRadius: radius.sm, padding: spacing.xs },
  breadcrumbRow: { flexDirection: 'row', alignItems: 'center' },
  detailLayout: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.xl,
  },
  detailLayoutMobile: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  detailLayoutWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  galleryCol: { gap: spacing.md },
  spinEntry: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  spinHint: { color: colors.muted, fontSize: 13, flexShrink: 1 },
  thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  thumbBox: {
    width: 76,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 3,
  },
  thumbBoxActive: { borderColor: colors.accent, borderWidth: 2 },
  infoCol: { gap: spacing.md },
  productTitle: {
    fontFamily: typography.serif,
    fontSize: 27,
    lineHeight: 34,
    color: colors.ink,
  },
  productTitleMobile: {
    fontSize: 22,
    lineHeight: 29,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
  },
  priceText: {
    fontFamily: typography.sans,
    fontSize: 22,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  description: {
    fontFamily: typography.sans,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
    maxWidth: 560,
  },
  selectorBlock: { gap: spacing.xs },
  selectorLabel: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  optionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  optionBtn: {
    minWidth: 50,
    paddingHorizontal: spacing.lg,
    paddingVertical: 9,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  colorOptionBtn: { flexDirection: 'row', gap: 6 },
  optionBtnActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  optionBtnOos: { borderColor: colors.border, backgroundColor: colors.surfaceAlt, opacity: 0.6 },
  optionText: { fontFamily: typography.sans, fontSize: 13, color: colors.ink },
  optionTextActive: { color: colors.accent, fontWeight: '700' },
  optionTextOos: { color: colors.muted, textDecorationLine: 'line-through' },
  swatchDot: {
    width: 11,
    height: 11,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  qtyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceSoft,
    paddingHorizontal: 4,
  },
  stepBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  qtyValue: {
    minWidth: 36,
    textAlign: 'center',
    fontFamily: typography.sans,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  inlineError: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#F0C5CD',
    padding: spacing.md,
    borderRadius: radius.sm,
  },
  inlineErrorText: { fontFamily: typography.sans, fontSize: 13, color: colors.danger },
  ctaGroup: { gap: spacing.sm, marginTop: spacing.xs },
  aiNotice: {
    marginTop: spacing.sm,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    gap: 4,
  },
  aiNoticeTitle: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  aiNoticeBody: {
    fontFamily: typography.sans,
    fontSize: 12,
    lineHeight: 19,
    color: colors.muted,
  },
  reviewsPanel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.md,
  },
  reviewsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontFamily: typography.serif, fontSize: 20, color: colors.ink },
  reviewList: { gap: spacing.md },
  reviewItem: {
    backgroundColor: colors.surfaceSoft,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: 6,
  },
  reviewTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  reviewStars: { fontFamily: typography.sans, fontSize: 13, fontWeight: '700', color: colors.accent },
  reviewDate: { fontFamily: typography.sans, fontSize: 12, color: colors.muted },
  reviewContent: { fontFamily: typography.sans, fontSize: 14, lineHeight: 20, color: colors.ink },
});
