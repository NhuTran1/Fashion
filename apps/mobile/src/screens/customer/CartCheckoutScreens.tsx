import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { FadeSlideIn, InteractiveCard } from '../../components/Motion';
import {
  EditorialButton,
  GarmentArtwork,
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, shadows, spacing, typography } from '../../theme/tokens';
import { Address, ApiClientError, CheckoutInput, EntityId, Order, Product, Variant } from '../../types/api';
import { createIdempotencyKey, formatDateTime, formatVnd, getOrderStatusLabel, getPaymentStatusLabel } from '../../utils/format';
import { demoOfferPrice } from '../../mock/demoMerchandising';
import { FieldInput } from '../../components/UiPrimitives';

interface VariantMeta {
  product: Product;
  variant: Variant;
}

/** Soft-curved shopping cart screen enforcing per-line mutation lock and server totals (M1-09). */
export function CartScreen(): React.ReactElement {
  const { user, cart, refreshCart, navigate, handleApiError, showToast } = useApp();

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [catalogMap, setCatalogMap] = useState<Record<EntityId, VariantMeta>>({});
  const [busyVariants, setBusyVariants] = useState<Record<EntityId, boolean>>({});

  const [excluded, setExcluded] = useState<EntityId[]>([]);
  const selected = cart.items.filter(({ variantId }) => !excluded.includes(variantId));
  const selectedSubtotal = selected.reduce((total, line) => total + Math.round(Number(line.lineTotal) * 100), 0) / 100;

  /** Fetch cart alongside active catalog metadata to render garment names and stock limits. */
  const loadCartAndMeta = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [_, productPage] = await Promise.all([
        refreshCart(),
        fashionApi.listProducts({ page: 1, pageSize: 100 }),
      ]);
      const nextMap: Record<EntityId, VariantMeta> = {};
      for (const p of productPage.items) {
        for (const v of p.variants) {
          nextMap[v.id] = { product: p, variant: v };
        }
      }
      setCatalogMap(nextMap);
    } catch (err) {
      setError(handleApiError(err, 'Không thể tải giỏ hàng.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError, refreshCart]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER') {
      void loadCartAndMeta();
    } else {
      setLoading(false);
    }
  }, [loadCartAndMeta, user]);

  /** Update absolute quantity for a single variant line while preventing concurrent taps. */
  const handleQuantityChange = async (variantId: EntityId, nextQty: number) => {
    if (nextQty < 1 || busyVariants[variantId]) return;
    setBusyVariants((prev) => ({ ...prev, [variantId]: true }));
    try {
      await fashionApi.setCartItemQuantity(variantId, { quantity: nextQty });
      await refreshCart();
    } catch (err) {
      const msg = handleApiError(err, 'Không thể cập nhật số lượng.');
      showToast('error', msg);
      if (err instanceof ApiClientError && err.code === 'OUT_OF_STOCK') {
        await refreshCart();
      }
    } finally {
      setBusyVariants((prev) => ({ ...prev, [variantId]: false }));
    }
  };

  /** Remove a variant line from Customer's cart and sync with server state. */
  const handleRemoveItem = async (variantId: EntityId) => {
    if (busyVariants[variantId]) return;
    setBusyVariants((prev) => ({ ...prev, [variantId]: true }));
    try {
      await fashionApi.removeCartItem(variantId);
      await refreshCart();
      showToast('info', 'Đã xóa sản phẩm khỏi giỏ hàng.');
    } catch (err) {
      showToast('error', handleApiError(err, 'Không thể xóa sản phẩm.'));
    } finally {
      setBusyVariants((prev) => ({ ...prev, [variantId]: false }));
    }
  };

  if (!user || user.role !== 'CUSTOMER') {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="empty"
          title="Giỏ hàng dành cho khách đã đăng nhập"
          message="Đăng nhập để xem giỏ và đặt đơn."
          actionLabel="Đăng nhập ngay"
          onAction={() => navigate({ name: 'auth', mode: 'login' })}
        />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Giỏ hàng của bạn</Text>

      {loading ? (
        <StateCard kind="loading" title="Đang tải giỏ hàng từ máy chủ..." />
      ) : error ? (
        <StateCard
          kind="error"
          title="Không thể tải giỏ hàng"
          message={error}
          actionLabel="Thử lại"
          onAction={() => void loadCartAndMeta()}
        />
      ) : cart.items.length === 0 ? (
        <StateCard
          kind="empty"
          title="Giỏ hàng đang trống"
          message="Hãy chọn sản phẩm phù hợp từ cửa hàng để thêm vào giỏ."
          actionLabel="Xem sản phẩm"
          onAction={() => navigate({ name: 'catalog' })}
        />
      ) : (
        <>
          <View style={styles.selectionBar}>
            <View style={{ flex: 1, minWidth: 145, gap: 4 }}>
              <Text style={styles.itemName}>Đã chọn {selected.length}/{cart.items.length} dòng</Text>
              <Text style={styles.itemMeta}>Đánh dấu các món bạn muốn đặt trong lần này.</Text>
            </View>
            <EditorialButton compact variant="secondary"
              label={selected.length === cart.items.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              onPress={() => setExcluded(selected.length === cart.items.length ? cart.items.map(({ variantId }) => variantId) : [])} />
          </View>
          <View style={styles.list}>
            {cart.items.map((line, idx) => {
              const meta = catalogMap[line.variantId];
              const isBusy = Boolean(busyVariants[line.variantId]);

              return (
                <FadeSlideIn key={line.variantId} delay={idx * 45} distance={12}>
                  <View style={[styles.cartRow, shadows.soft]}>
                    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !excluded.includes(line.variantId) }}
                      accessibilityLabel={`Chọn mua ${meta?.product.name ?? line.variantId}`}
                      onPress={() => setExcluded((previous) => previous.includes(line.variantId) ? previous.filter((id) => id !== line.variantId) : [...previous, line.variantId])}
                      style={styles.selectLine}>
                      <View style={[styles.selectionBox, !excluded.includes(line.variantId) && styles.selectionChecked]}>
                        <Text style={styles.selectLabel}>{excluded.includes(line.variantId) ? '' : '✓'}</Text>
                      </View>
                    </Pressable>
                    <View style={styles.cartThumb}>
                      <GarmentArtwork
                        uri={meta?.product.images[0]?.url}
                        altText={meta?.product.name || `Mẫu #${line.variantId}`}
                        height={88}
                        hideCaption
                        frameless
                      />
                    </View>
                    <View style={styles.cartInfo}>
                      <Text style={styles.itemName}>
                        {meta ? meta.product.name : `Sản phẩm biến thể #${line.variantId}`}
                      </Text>
                      <Text style={styles.itemMeta}>
                        {meta
                          ? `Cỡ ${meta.variant.size} · Màu ${meta.variant.color} · Mã ${meta.variant.sku}`
                          : `Mã biến thể: ${line.variantId}`}
                      </Text>
                      <Text style={styles.itemPrice}>
                        Đơn giá {formatVnd(line.unitPrice)}
                      </Text>

                      <View style={styles.cartControls}>
                        <View style={styles.stepper}>
                          <Pressable
                            disabled={isBusy || line.quantity <= 1}
                            onPress={() =>
                              void handleQuantityChange(line.variantId, line.quantity - 1)
                            }
                            style={[styles.stepBtn, (isBusy || line.quantity <= 1) && { opacity: 0.4 }]}
                          >
                            <Text style={styles.stepText}>-</Text>
                          </Pressable>
                          <Text style={styles.qtyVal}>{line.quantity}</Text>
                          <Pressable
                            disabled={isBusy}
                            onPress={() =>
                              void handleQuantityChange(line.variantId, line.quantity + 1)
                            }
                            style={[styles.stepBtn, isBusy && { opacity: 0.4 }]}
                          >
                            <Text style={styles.stepText}>+</Text>
                          </Pressable>
                        </View>

                        <EditorialButton
                          label="Xóa"
                          variant="ghost"
                          compact
                          disabled={isBusy}
                          onPress={() => void handleRemoveItem(line.variantId)}
                        />
                      </View>
                    </View>
                    <View style={styles.lineTotalCol}>
                      <Text style={styles.lineTotal}>{formatVnd(line.lineTotal)}</Text>
                    </View>
                  </View>
                </FadeSlideIn>
              );
            })}
          </View>

          <FadeSlideIn delay={80} distance={12}>
            <View style={[styles.summaryCard, shadows.card]}>
              <View style={styles.rowBetween}>
                <Text style={styles.summaryLabel}>Tạm tính món đã chọn</Text>
                <Text style={styles.summaryValue}>{formatVnd(selectedSubtotal.toFixed(2))}</Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.summaryMuted}>Phí giao hàng</Text>
                <Text style={styles.summaryMuted}>0 ₫</Text>
              </View>
              <EditorialButton
                label={`Đặt hàng (${selected.length})`}
                disabled={!selected.length || Object.values(busyVariants).some(Boolean)}
                onPress={() => navigate({ name: 'checkout', variantIds: selected.map(({ variantId }) => variantId) })}
                style={{ marginTop: spacing.sm }}
              />
            </View>
          </FadeSlideIn>
        </>
      )}
    </ScrollView>
  );
}

/**
 * Simulated COD checkout confirmation screen supporting Idempotency-Key retries,
 * CART_CHANGED/OUT_OF_STOCK recovery, and IDEMPOTENCY_CONFLICT locking (M1-06 / M1-09).
 */
export function CheckoutScreen({ variantIds }: { variantIds?: EntityId[] }): React.ReactElement {
  const { user, cart, demoOffers, refreshCart, navigate, goBack, handleApiError, showToast } = useApp();

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<EntityId | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => createIdempotencyKey());
  const [pendingOrder, setPendingOrder] = useState<CheckoutInput | null>(null);
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [conflictLocked, setConflictLocked] = useState<boolean>(false);
  const [voucherInput, setVoucherInput] = useState<string>('');


  /** Load latest server cart and Customer shipping addresses before checkout. */
  const loadCheckoutData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      await refreshCart();
      const addrList = await fashionApi.listAddresses();
      setAddresses(addrList);
      const def = addrList.find((a) => a.isDefault) ?? addrList[0];
      setSelectedAddressId(def?.id ?? null);
    } catch (err) {
      setLoadError(handleApiError(err, 'Không thể tải dữ liệu thanh toán.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError, refreshCart]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER') {
      void loadCheckoutData();
    } else {
      setLoading(false);
    }
  }, [loadCheckoutData, user]);

  const selectedLines = cart.items.filter(({ variantId }) => !variantIds || variantIds.includes(variantId));
  const subtotal = selectedLines.reduce((total, line) => total + Math.round(Number(line.lineTotal) * 100), 0) / 100;
  const voucherCode = voucherInput.trim().toUpperCase();
  const matchingOffers = demoOffers.filter((offer) => selectedLines.some(({ variantId }) => variantId === offer.variantId));
  const matchingOffer = matchingOffers.find(({ code }) => code === voucherCode);
  const discountedLine = selectedLines.find(({ variantId }) => variantId === matchingOffer?.variantId);
  const discount = matchingOffer && discountedLine
    ? (Number(discountedLine.unitPrice) - Number(demoOfferPrice({ price: discountedLine.unitPrice }, matchingOffer))) * discountedLine.quantity
    : 0;

  /** Gửi lại đúng nội dung và mã yêu cầu khi chưa biết kết quả lượt đặt trước. */
  const handlePlaceOrder = async () => {
    if (submittingRef.current || conflictLocked) return;
    if (!selectedAddressId) {
      setCheckoutError('Vui lòng chọn hoặc thêm địa chỉ giao hàng.');
      return;
    }
    if (!pendingOrder && (!selectedLines.length || (variantIds && selectedLines.length !== variantIds.length))) {
      setCheckoutError('Giỏ hàng đã thay đổi. Vui lòng quay lại giỏ để chọn lại sản phẩm.');
      return;
    }
    if (!pendingOrder && voucherCode && !/^[A-Z0-9-]{3,24}$/.test(voucherCode)) {
      setCheckoutError('Mã giảm giá phải có 3–24 chữ cái, chữ số hoặc dấu gạch ngang.');
      return;
    }
    const payload: CheckoutInput = pendingOrder ?? {
      addressId: selectedAddressId,
      method: 'COD',
      items: selectedLines.map(({ variantId, quantity }) => ({ variantId, quantity })),
      ...(voucherCode ? { voucherCode } : {}),
    };
    setPendingOrder(payload);
    submittingRef.current = true;
    setSubmitting(true);
    setCheckoutError(null);
    try {
      const result = await fashionApi.checkoutCod(idempotencyKey, payload);
      await refreshCart();
      showToast('success', 'Đã đặt hàng thành công.');
      navigate({ name: 'order-success', order: result.order, replayed: result.replayed });
    } catch (err) {
      setCheckoutError(handleApiError(err, 'Không thể đặt hàng.'));
      if (err instanceof ApiClientError) {
        if (err.code === 'IDEMPOTENCY_CONFLICT') {
          setConflictLocked(true);
        } else if ([400, 404, 409].includes(err.status)) {
          setPendingOrder(null);
          setIdempotencyKey(createIdempotencyKey());
          await refreshCart();
        }
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!user || user.role !== 'CUSTOMER') {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="error"
          title="Bạn cần đăng nhập"
          actionLabel="Đăng nhập"
          onAction={() => navigate({ name: 'auth', mode: 'login' })}
        />
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.pagePad}>
        <StateCard kind="loading" title="Đang tải thông tin đặt hàng…" />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="error"
          title="Lỗi tải trang thanh toán"
          message={loadError}
          actionLabel="Thử lại"
          onAction={() => void loadCheckoutData()}
        />
      </View>
    );
  }

  if (selectedLines.length === 0 && !pendingOrder) {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="empty"
          title="Giỏ hàng trống"
          message="Quay lại giỏ hàng hoặc chọn sản phẩm trước khi thanh toán."
          actionLabel="Quay lại giỏ hàng"
          onAction={() => navigate({ name: 'cart' })}
        />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.rowBetween}>
        <EditorialButton label="Quay lại giỏ" variant="secondary" compact onPress={goBack} />
        <StatusBadge label="Thu tiền khi nhận hàng" tone="accent" />
      </View>

      <Text style={styles.title}>Xác nhận đặt hàng</Text>

      <FadeSlideIn distance={12}>
        <View style={[styles.noticeBox, shadows.soft]}>
          <Text style={styles.noticeTitle}>Thanh toán khi nhận hàng</Text>
          <Text style={styles.noticeBody}>
            Đây là đơn thử nghiệm thu tiền khi nhận hàng. Đơn mới sẽ chờ cửa hàng xác nhận.
          </Text>
        </View>
      </FadeSlideIn>

      {/* Address selection */}
      <FadeSlideIn delay={50} distance={12}>
        <View style={[styles.summaryCard, shadows.card]}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionHeading}>Địa chỉ giao hàng</Text>
            <EditorialButton
              label="Quản lý địa chỉ"
              variant="ghost"
              compact
              onPress={() => navigate({ name: 'addresses' })}
            />
          </View>
          {addresses.length === 0 ? (
            <StateCard
              kind="empty"
              title="Chưa có địa chỉ giao hàng"
              message="Bạn cần tạo ít nhất một địa chỉ trước khi đặt đơn."
              actionLabel="Thêm địa chỉ ngay"
              onAction={() => navigate({ name: 'addresses' })}
            />
          ) : (
            <View style={styles.addrOptions}>
              {addresses.map((addr) => {
                const active = addr.id === selectedAddressId;
                return (
                  <InteractiveCard
                    key={addr.id}
                    onPress={() => { if (!pendingOrder) setSelectedAddressId(addr.id); }}
                    style={[styles.addrPick, active && styles.addrPickActive]}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={styles.itemName}>{addr.name}</Text>
                      {addr.isDefault ? <StatusBadge label="Mặc định" tone="accent" /> : null}
                    </View>
                    <Text style={styles.itemMeta}>{addr.phone}</Text>
                    <Text style={styles.addrBody}>{addr.addressText}</Text>
                    {addr.distanceKm !== undefined ? (
                      <Text style={styles.addrBody}>
                        {addr.distanceKm.toLocaleString('vi-VN')} km đường chim bay từ điểm gửi
                      </Text>
                    ) : null}
                  </InteractiveCard>
                );
              })}
            </View>
          )}
        </View>
      </FadeSlideIn>

      {/* Order Snapshot Preview */}
      <FadeSlideIn delay={90} distance={12}>
        <View style={[styles.summaryCard, shadows.card]}>
          <Text style={styles.sectionHeading}>Tóm tắt đơn hàng</Text>
          {selectedLines.map((item) => (
            <View key={item.variantId} style={styles.rowBetween}>
              <Text style={styles.itemMeta}>
                Biến thể #{item.variantId} × {item.quantity}
              </Text>
              <Text style={styles.summaryMuted}>{formatVnd(item.lineTotal)}</Text>
            </View>
          ))}
          <View style={styles.divider} />
          <View style={styles.rowBetween}>
            <Text style={styles.summaryMuted}>Tạm tính</Text>
            <Text style={styles.summaryMuted}>{formatVnd(subtotal.toFixed(2))}</Text>
          </View>
          <View style={styles.rowBetween}>
            <Text style={styles.summaryMuted}>Phí giao hàng</Text>
            <Text style={styles.summaryMuted}>0 ₫</Text>
          </View>
          <View style={styles.rowBetween}>
            <Text style={styles.summaryLabel}>Tổng dự kiến khi nhận hàng</Text>
            <Text style={styles.summaryValue}>{formatVnd((subtotal - discount).toFixed(2))}</Text>
          </View>
          {discount > 0 ? <Text style={styles.summaryMuted}>Đã giảm {formatVnd(discount.toFixed(2))}</Text> : null}
          <FieldInput label="Mã giảm giá" value={voucherInput} onChangeText={setVoucherInput}
            maxLength={24} autoCapitalize="characters" editable={!pendingOrder}
            placeholder="Nhập mã hoặc chọn mã bên dưới" />
          <View style={styles.rowBetween}>
            {matchingOffers.map(({ code, percent }) => <EditorialButton key={code} compact
              label={`${code} · giảm ${percent}%`} disabled={Boolean(pendingOrder)}
              variant={voucherCode === code ? 'primary' : 'secondary'} onPress={() => setVoucherInput(code)} />)}
            {!matchingOffers.length && !pendingOrder ? <EditorialButton label="Xem mã giảm giá" compact
              variant="ghost" onPress={() => navigate({ name: 'catalog', view: 'offers' })} /> : null}
          </View>
        </View>
      </FadeSlideIn>

      {checkoutError ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{checkoutError}</Text>
          {conflictLocked ? (
            <EditorialButton
              label="Kiểm tra lịch sử đơn"
              variant="secondary"
              compact
              onPress={() => navigate({ name: 'orders' })}
              style={{ marginTop: spacing.sm }}
            />
          ) : null}
        </View>
      ) : null}

      <View style={styles.checkoutActions}>
        <EditorialButton
          label={pendingOrder ? 'Thử lại đơn đã gửi' : 'Xác nhận đặt hàng'}
          loading={submitting}
          disabled={addresses.length === 0 || conflictLocked}
          onPress={() => void handlePlaceOrder()}
        />
      </View>
    </ScrollView>
  );
}

/** Order confirmation screen shown identically for 201 Created and 200 Replay. */
export function OrderSuccessScreen({
  order,
  replayed,
}: {
  order: Order;
  replayed: boolean;
}): React.ReactElement {
  const { navigate } = useApp();

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <FadeSlideIn distance={16} duration={400}>
        <View style={[styles.summaryCard, shadows.lifted]}>
          <View style={styles.rowBetween}>
            <StatusBadge
              label={replayed ? 'Đã xác nhận đơn đã gửi' : 'Đã tạo đơn'}
              tone="success"
            />
            <StatusBadge label="Trả khi nhận hàng" tone="accent" />
          </View>
          <Text style={styles.title}>Đặt hàng thành công · Đơn #{order.id}</Text>
          <Text style={styles.noticeBody}>
            Đơn hàng đã được ghi nhận lúc {formatDateTime(order.createdAt)}. Trạng thái hiện tại:{' '}
            {getOrderStatusLabel(order.status)} · {getPaymentStatusLabel(order.paymentStatus)}.
          </Text>

          <View style={styles.divider} />
          <Text style={styles.sectionHeading}>Thông tin người nhận</Text>
          <Text style={styles.itemName}>{order.address.name}</Text>
          <Text style={styles.itemMeta}>{order.address.phone}</Text>
          <Text style={styles.addrBody}>{order.address.addressText}</Text>

          <View style={styles.divider} />
          {order.items.map((line) => (
            <View key={line.id} style={styles.rowBetween}>
              <Text style={styles.itemMeta}>
                {line.name} ({line.size}/{line.color}) × {line.quantity}
              </Text>
              <Text style={styles.summaryMuted}>{formatVnd(line.lineTotal)}</Text>
            </View>
          ))}

          <View style={styles.divider} />
          <View style={styles.rowBetween}>
            <Text style={styles.summaryLabel}>Tổng cộng</Text>
            <Text style={styles.summaryValue}>{formatVnd(order.total)}</Text>
          </View>

          <View style={styles.checkoutActions}>
            <EditorialButton
              label="Xem chi tiết đơn hàng"
              onPress={() => navigate({ name: 'order-detail', orderId: order.id })}
            />
            <EditorialButton
              label="Tiếp tục mua sắm"
              variant="secondary"
              onPress={() => navigate({ name: 'catalog' })}
            />
          </View>
        </View>
      </FadeSlideIn>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.canvas },
  pagePad: { padding: spacing.lg, maxWidth: 820, width: '100%', alignSelf: 'center' },
  content: {
    padding: spacing.md,
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
    gap: spacing.md,
    paddingBottom: 76,
  },
  title: { fontFamily: typography.serif, fontSize: 23, color: colors.ink },
  sectionHeading: { fontFamily: typography.sans, fontSize: 15, fontWeight: '700', color: colors.ink },
  list: { gap: spacing.md },
  cartRow: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    alignItems: 'center',
  },
  selectLine: { minWidth: 34, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  selectionBar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm,
    padding: spacing.sm, backgroundColor: colors.accentSoft, borderRadius: radius.sm },
  selectionBox: { width: 23, height: 23, borderWidth: 1, borderColor: colors.borderStrong,
    alignItems: 'center', justifyContent: 'center', borderRadius: 5, backgroundColor: colors.surface },
  selectionChecked: { borderColor: colors.accent, backgroundColor: colors.accent },
  selectLabel: { color: colors.surface, fontSize: 16, fontWeight: '800' },
  cartThumb: { width: 76 },
  cartInfo: { flex: 1, minWidth: 180, gap: 4 },
  itemName: { fontFamily: typography.sans, fontSize: 15, fontWeight: '600', color: colors.ink },
  itemMeta: { fontFamily: typography.sans, fontSize: 13, color: colors.muted },
  itemPrice: { fontFamily: typography.sans, fontSize: 13, color: colors.ink },
  cartControls: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.xs },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceSoft,
    paddingHorizontal: 3,
  },
  stepBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 15, fontWeight: '600', color: colors.ink },
  qtyVal: {
    minWidth: 28,
    textAlign: 'center',
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  lineTotalCol: { alignItems: 'flex-end', paddingRight: spacing.xs },
  lineTotal: {
    fontFamily: typography.sans,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  rowBetween: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  summaryLabel: { fontFamily: typography.sans, fontSize: 15, fontWeight: '700', color: colors.ink },
  summaryValue: {
    fontFamily: typography.sans,
    fontSize: 21,
    fontWeight: '700',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  summaryMuted: {
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.muted,
    fontVariant: ['tabular-nums'],
  },
  noticeBox: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: '#CFDAEC',
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: 4,
  },
  noticeTitle: { fontFamily: typography.sans, fontSize: 13, fontWeight: '700', color: colors.accent },
  noticeBody: { fontFamily: typography.sans, fontSize: 13, lineHeight: 20, color: colors.ink },
  addrOptions: { gap: spacing.sm },
  addrPick: {
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
    gap: 3,
  },
  addrPickActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  addrBody: { fontFamily: typography.sans, fontSize: 13, color: colors.ink },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.xs },
  errorBanner: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#F0C5CD',
    borderRadius: radius.md,
    padding: spacing.lg,
  },
  errorBannerText: { fontFamily: typography.sans, fontSize: 13, color: colors.danger },
  checkoutActions: { gap: spacing.sm, marginTop: spacing.xs },
});
