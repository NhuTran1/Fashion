import { DeliveryPointButton } from '../../components/DeliveryPointButton';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CustomerReturnsPanel } from '../../components/ReturnPanels';
import { fashionApi } from '../../api/client';
import {
  AnimatedProgressTrack,
  FadeSlideIn,
  InteractiveCard,
} from '../../components/Motion';
import { EditorialButton, StateCard, StatusBadge } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, shadows, spacing, typography } from '../../theme/tokens';
import { ApiClientError, EntityId, Order, OrderLine, OrderStatus } from '../../types/api';
import {
  formatDateTime,
  formatVnd,
  displayProductName,
  getOrderStatusLabel,
  getPaymentStatusLabel,
} from '../../utils/format';

const STEP_LABELS = ['Chờ xác nhận', 'Đã xác nhận', 'Đóng gói', 'Đang giao', 'Đã giao'];
const ORDER_STEPS: OrderStatus[] = ['PENDING', 'CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERED'];

/** Map OrderStatus to a consistent badge tone. */
function orderStatusTone(
  status: OrderStatus,
): 'neutral' | 'accent' | 'success' | 'warning' | 'danger' {
  switch (status) {
    case 'PENDING':
      return 'warning';
    case 'CONFIRMED':
    case 'PACKING':
    case 'SHIPPING':
      return 'accent';
    case 'DELIVERED':
      return 'success';
    case 'CANCELLED':
      return 'danger';
  }
}

/** Customer order history screen with interactive order cards and stagger entrance. */
export function OrdersListScreen(): React.ReactElement {
  const { user, navigate, handleApiError } = useApp();

  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Fetch paginated orders belonging strictly to the authenticated Customer. */
  const fetchOrders = useCallback(
    async (targetPage: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fashionApi.listMyOrders(targetPage, 10);
        setOrders((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
        setPage(res.page);
      } catch (err) {
        setError(handleApiError(err, 'Không thể tải danh sách đơn hàng.'));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [handleApiError],
  );

  useEffect(() => {
    if (user?.role === 'CUSTOMER') {
      void fetchOrders(1, false);
    } else {
      setLoading(false);
    }
  }, [fetchOrders, user]);

  if (!user || user.role !== 'CUSTOMER') {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="empty"
          title="Bạn cần đăng nhập"
          message="Đăng nhập tài khoản Khách hàng để xem lịch sử và trạng thái đơn hàng."
          actionLabel="Đăng nhập"
          onAction={() => navigate({ name: 'auth', mode: 'login' })}
        />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Đơn hàng của tôi</Text>

      {loading && orders.length === 0 ? (
        <StateCard kind="loading" title="Đang tải lịch sử đơn hàng..." />
      ) : error && orders.length === 0 ? (
        <StateCard
          kind="error"
          title="Không thể tải đơn hàng"
          message={error}
          actionLabel="Thử lại"
          onAction={() => void fetchOrders(1, false)}
        />
      ) : orders.length === 0 ? (
        <StateCard
          kind="empty"
          title="Bạn chưa có đơn hàng nào"
          message="Các đơn đặt COD mô phỏng sẽ xuất hiện tại đây."
          actionLabel="Xem sản phẩm"
          onAction={() => navigate({ name: 'catalog' })}
        />
      ) : (
        <View style={styles.list}>
          {orders.map((order, idx) => (
            <FadeSlideIn key={order.id} delay={idx * 45} distance={12}>
              <InteractiveCard
                onPress={() => navigate({ name: 'order-detail', orderId: order.id })}
                style={styles.orderCard}
              >
                <View style={styles.rowBetween}>
                  <Text style={styles.orderId}>Đơn #{order.id}</Text>
                  <StatusBadge
                    label={getOrderStatusLabel(order.status)}
                    tone={orderStatusTone(order.status)}
                  />
                </View>
                <Text style={styles.metaText}>Đặt lúc: {formatDateTime(order.createdAt)}</Text>
                <Text style={styles.metaText}>
                  {order.items.length} sản phẩm · {getPaymentStatusLabel(order.paymentStatus)}
                </Text>
                <View style={styles.rowBetween}>
                  <Text style={styles.totalText}>{formatVnd(order.total)}</Text>
                  <Text style={styles.linkText}>Xem chi tiết</Text>
                </View>
              </InteractiveCard>
            </FadeSlideIn>
          ))}

          {orders.length < total ? (
            <EditorialButton
              label={loadingMore ? 'Đang tải...' : `Tải thêm (${orders.length}/${total})`}
              variant="secondary"
              loading={loadingMore}
              onPress={() => void fetchOrders(page + 1, true)}
            />
          ) : null}
        </View>
      )}
    </ScrollView>
  );
}

/** Customer order detail screen featuring animated status progress bar, cancel flow, and review picker. */
export function OrderDetailScreen({ orderId }: { orderId: EntityId }): React.ReactElement {
  const {
    user,
    navigate,
    goBack,
    refreshCart,
    reviewedOrderItems,
    markOrderItemReviewed,
    handleApiError,
    showToast,
  } = useApp();

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isNotFound, setIsNotFound] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [showReorder, setShowReorder] = useState(false);
  const [reorderQuantities, setReorderQuantities] = useState<Record<EntityId, number>>({});
  const [cancelError, setCancelError] = useState<string | null>(null);

  /** Load single Customer-owned order detail. */
  const fetchOrder = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsNotFound(false);
    try {
      const data = await fashionApi.getMyOrder(orderId);
      setOrder(data);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        setIsNotFound(true);
      }
      setError(handleApiError(err, 'Không thể tải chi tiết đơn hàng.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError, orderId]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER') {
      void fetchOrder();
    } else {
      setLoading(false);
    }
  }, [fetchOrder, user]);

  /** Cancel a PENDING order and reload order state if server reports INVALID_ORDER_STATE. */
  const handleCancelOrder = async () => {
    if (!order || order.status !== 'PENDING') return;
    setCancelling(true);
    setCancelError(null);
    try {
      const updated = await fashionApi.cancelMyOrder(order.id);
      setOrder(updated);
      showToast('info', `Đơn #${order.id} đã được hủy và hoàn tồn kho.`);
    } catch (err) {
      const msg = handleApiError(err, 'Không thể hủy đơn hàng.');
      setCancelError(msg);
      if (err instanceof ApiClientError && err.code === 'INVALID_ORDER_STATE') {
        await fetchOrder();
      }
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.pagePad}>
        <StateCard kind="loading" title={`Đang tải đơn #${orderId}...`} />
      </View>
    );
  }

  if (error || !order) {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="error"
          title={isNotFound ? 'Không tìm thấy đơn hàng (404)' : 'Lỗi tải chi tiết đơn'}
          message={error || 'Đơn hàng không tồn tại hoặc không thuộc tài khoản của bạn.'}
          actionLabel={isNotFound ? 'Về danh sách đơn' : 'Thử lại'}
          onAction={() => (isNotFound ? navigate({ name: 'orders' }) : void fetchOrder())}
        />
      </View>
    );
  }

  const stepIdx = ORDER_STEPS.indexOf(order.status);
  const progressRatio = order.status === 'CANCELLED' ? 1 : (stepIdx + 1) / ORDER_STEPS.length;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.rowBetween}>
        <EditorialButton label="Quay lại" variant="secondary" compact onPress={goBack} />
        <StatusBadge label={getOrderStatusLabel(order.status)} tone={orderStatusTone(order.status)} />
      </View>

      <View style={styles.detailHeading}>
        <View style={{ flex: 1, minWidth: 180 }}>
          <Text style={styles.metaText}>Đơn hàng của bạn</Text>
          <Text style={styles.title}>Đơn #{order.id}</Text>
          <Text style={styles.metaText}>Đặt lúc {formatDateTime(order.createdAt)}</Text>
        </View>
        <View>
          <Text style={styles.metaText}>Tổng đơn</Text>
          <Text style={styles.totalText}>{formatVnd(order.total)}</Text>
        </View>
      </View>
      <FadeSlideIn distance={12}>
        <View style={[styles.card, shadows.card]}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionHeading}>Tiến trình giao hàng</Text>
            <StatusBadge label={getPaymentStatusLabel(order.paymentStatus)}
              tone={order.paymentStatus === 'PAID' ? 'success' : 'warning'} />
          </View>
          {order.status !== 'CANCELLED' ? <View style={styles.timelineWrap}>
            <AnimatedProgressTrack progress={progressRatio} color={colors.accent} />
            <View style={styles.timelineLabels}>
              {ORDER_STEPS.map((step, index) => (
                <View key={step} style={styles.timelineColumn}>
                  <Text style={[styles.timelineStepText, stepIdx >= index && styles.timelineStepActive]}
                    accessibilityLabel={stepIdx === index ? `${STEP_LABELS[index]}, trạng thái hiện tại` : STEP_LABELS[index]}>
                    {stepIdx > index ? '✓ ' : ''}{STEP_LABELS[index]}
                  </Text>
                </View>
              ))}
            </View>
          </View> : <Text style={styles.cancelNote}>Đơn hàng đã hủy</Text>}

          {order.cancelReason ? (
            <Text style={styles.cancelNote}>Lý do hủy: {order.cancelReason}</Text>
          ) : null}

          <View style={styles.divider} />
          <Text style={styles.sectionHeading}>Thông tin nhận hàng</Text>
          <Text style={styles.boldText}>{order.address.name}</Text>
          <Text style={styles.metaText}>{order.address.phone}</Text>
          <Text style={styles.bodyText}>{order.address.addressText}</Text>
          <DeliveryPointButton point={order.address.deliveryPoint} />

          {order.status === 'PENDING' ? (
            <View style={styles.cancelWrap}>
              {cancelError ? <Text style={styles.errorText}>{cancelError}</Text> : null}
              <EditorialButton
                label="Hủy đơn hàng"
                variant="danger"
                loading={cancelling}
                onPress={() => void handleCancelOrder()}
              />
            </View>
          ) : null}
        </View>
      </FadeSlideIn>

      <FadeSlideIn delay={70} distance={12}>
        <View style={[styles.card, shadows.card]}>
          <Text style={styles.sectionHeading}>Sản phẩm trong đơn</Text>
          {!fashionApi.isMockMode() ? (
            <EditorialButton label={showReorder ? 'Đóng chọn món' : 'Chọn món mua lại'} variant="secondary" compact
              disabled={reordering} onPress={() => { setShowReorder((shown) => !shown); setReorderQuantities({}); }} />
          ) : null}
          {showReorder ? <View style={styles.reorderPanel}>
            <Text style={styles.metaText}>Chọn món và số lượng muốn thêm vào giỏ.</Text>
            {order.items.map((line) => {
              const quantity = reorderQuantities[line.id] ?? 0;
              return <View key={line.id} style={styles.rowBetween}>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: quantity > 0 }}
                  accessibilityLabel={`Mua lại ${displayProductName(line.name)}, màu ${line.color}, cỡ ${line.size}`}
                  disabled={reordering}
                  style={styles.reorderLine}
                  onPress={() => setReorderQuantities((previous) => ({ ...previous, [line.id]: quantity ? 0 : 1 }))}>
                  <Text style={styles.reorderCheck}>{quantity ? '☑' : '☐'}</Text>
                  <View style={{ flexShrink: 1 }}>
                    <Text style={styles.boldText}>{displayProductName(line.name)}</Text>
                    <Text style={styles.metaText}>Màu {line.color} · Cỡ {line.size}</Text>
                  </View>
                </Pressable>
                {quantity > 0 && line.quantity > 1 ? <View style={styles.quantityPick}>
                  <EditorialButton label="−" compact disabled={quantity <= 1 || reordering} variant="ghost"
                    onPress={() => setReorderQuantities((previous) => ({ ...previous, [line.id]: quantity - 1 }))} />
                  <Text style={styles.boldText}>{quantity}</Text>
                  <EditorialButton label="+" compact disabled={quantity >= line.quantity || reordering} variant="ghost"
                    onPress={() => setReorderQuantities((previous) => ({ ...previous, [line.id]: quantity + 1 }))} />
                </View> : null}
              </View>;
            })}
            <EditorialButton label="Thêm món đã chọn vào giỏ" compact loading={reordering}
              disabled={!Object.values(reorderQuantities).some(Boolean)}
              onPress={async () => {
                setReordering(true);
                try {
                  const selected = Object.entries(reorderQuantities).filter(([, quantity]) => quantity > 0)
                    .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
                  await fashionApi.reorder(order.id, selected);
                  await refreshCart();
                  navigate({ name: 'cart' });
                } catch (err) {
                  showToast('error', handleApiError(err, 'Chưa thể thêm các món đã chọn.'));
                } finally { setReordering(false); }
              }} />
          </View> : null}
          {order.items.map((line) => (
            <OrderItemReviewRow
              key={line.id}
              line={line}
              orderStatus={order.status}
              alreadyReviewedInSession={Boolean(line.reviewed || reviewedOrderItems[line.id])}
              onReviewed={() => markOrderItemReviewed(line.id)}
            />
          ))}
          <View style={styles.divider} />
          <View style={styles.rowBetween}>
            <Text style={styles.metaText}>Tạm tính</Text>
            <Text style={styles.metaText}>{formatVnd(order.subtotal)}</Text>
          </View>
          <View style={styles.rowBetween}>
            <Text style={styles.metaText}>Phí giao hàng</Text>
            <Text style={styles.metaText}>{formatVnd(order.shippingFee)}</Text>
          </View>
          <View style={styles.rowBetween}>
            <Text style={styles.boldText}>Tổng đơn</Text>
            <Text style={styles.totalText}>{formatVnd(order.total)}</Text>
          </View>
        </View>
      </FadeSlideIn>
      {order.status === 'DELIVERED' && !fashionApi.isMockMode() ? <CustomerReturnsPanel order={order} /> : null}
    </ScrollView>
  );
}

/** Per-order-item display with verified-purchase review form unlocked only on DELIVERED orders. */
function OrderItemReviewRow({
  line,
  orderStatus,
  alreadyReviewedInSession,
  onReviewed,
}: {
  line: OrderLine;
  orderStatus: OrderStatus;
  alreadyReviewedInSession: boolean;
  onReviewed: () => void;
}): React.ReactElement {
  const { handleApiError, showToast } = useApp();

  const [openForm, setOpenForm] = useState(false);
  const [rating, setRating] = useState(5);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedAlreadyExists, setLockedAlreadyExists] = useState(false);

  /** Submit a verified-purchase review for this specific orderItemId. */
  const handleSubmitReview = async () => {
    setError(null);
    if (!content.trim()) {
      setError('Vui lòng nhập nhận xét của bạn.');
      return;
    }
    setSubmitting(true);
    try {
      await fashionApi.createReview({
        orderItemId: line.id,
        rating,
        content: content.trim(),
      });
      onReviewed();
      setOpenForm(false);
      showToast('success', 'Đã gửi đánh giá sản phẩm thành công.');
    } catch (err) {
      const msg = handleApiError(err, 'Không thể gửi đánh giá.');
      setError(msg);
      if (err instanceof ApiClientError) {
        if (err.code === 'REVIEW_ALREADY_EXISTS') {
          setLockedAlreadyExists(true);
          onReviewed();
        } else if (err.code === 'REVIEW_NOT_ELIGIBLE') {
          setOpenForm(false);
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const reviewed = alreadyReviewedInSession || lockedAlreadyExists;

  return (
    <View style={styles.lineBox}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.boldText}>{displayProductName(line.name)}</Text>
          <Text style={styles.metaText}>
            Cỡ {line.size} · Màu {line.color} · Mã {line.sku}
          </Text>
          <Text style={styles.metaText}>
            {formatVnd(line.unitPrice)} × {line.quantity}
          </Text>
        </View>
        <Text style={styles.boldText}>{formatVnd(line.lineTotal)}</Text>
      </View>

      {orderStatus === 'DELIVERED' ? (
        <View style={styles.reviewActionArea}>
          {reviewed ? (
            <StatusBadge label="Đã đánh giá dòng hàng này" tone="success" />
          ) : !openForm ? (
            <EditorialButton
              label="Viết đánh giá"
              variant="secondary"
              compact
              onPress={() => {
                setError(null);
                setOpenForm(true);
              }}
            />
          ) : (
            <FadeSlideIn distance={8} style={{ width: '100%' }}>
              <View style={styles.reviewForm}>
                <Text style={styles.formLabel}>Chọn số sao</Text>
                <View style={styles.starRow}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Pressable
                      key={star}
                      onPress={() => setRating(star)}
                      style={[styles.starBtn, rating >= star && styles.starBtnActive]}
                    >
                      <Text style={[styles.starText, rating >= star && styles.starTextActive]}>
                        {star} ★
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput
                  value={content}
                  onChangeText={setContent}
                  placeholder="Chia sẻ cảm nhận về chất vải, phom dáng, kích cỡ..."
                  placeholderTextColor={colors.muted}
                  multiline
                  style={styles.reviewInput}
                />
                {error ? <Text style={styles.errorText}>{error}</Text> : null}
                <View style={styles.rowGap}>
                  <EditorialButton
                    label="Gửi đánh giá"
                    compact
                    loading={submitting}
                    onPress={() => void handleSubmitReview()}
                  />
                  <EditorialButton
                    label="Đóng"
                    variant="secondary"
                    compact
                    disabled={submitting}
                    onPress={() => setOpenForm(false)}
                  />
                </View>
              </View>
            </FadeSlideIn>
          )}
        </View>
      ) : null}
    </View>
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
  orderCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  timelineWrap: { gap: spacing.xs, marginVertical: spacing.xs },
  timelineLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  reorderPanel: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt },
  reorderLine: { flex: 1, minWidth: 175, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  reorderCheck: { color: colors.accent, fontSize: 21, fontWeight: '700' },
  quantityPick: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  detailHeading: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.md,
    alignItems: 'center', backgroundColor: colors.accentSoft, borderRadius: radius.md, padding: spacing.md },
  timelineColumn: { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  timelineStepText: { fontFamily: typography.sans, fontSize: 10, color: colors.muted },
  timelineStepActive: { color: colors.accent, fontWeight: '700' },
  rowBetween: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowGap: { flexDirection: 'row', gap: spacing.sm },
  orderId: { fontFamily: typography.sans, fontSize: 16, fontWeight: '700', color: colors.ink },
  metaText: { fontFamily: typography.sans, fontSize: 13, color: colors.muted },
  bodyText: { fontFamily: typography.sans, fontSize: 14, color: colors.ink, lineHeight: 20 },
  boldText: { fontFamily: typography.sans, fontSize: 14, fontWeight: '600', color: colors.ink },
  totalText: {
    fontFamily: typography.sans,
    fontSize: 16,
    fontWeight: '700',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  linkText: { fontFamily: typography.sans, fontSize: 13, fontWeight: '600', color: colors.accent },
  cancelNote: { fontFamily: typography.sans, fontSize: 13, color: colors.danger },
  cancelWrap: { marginTop: spacing.sm, gap: spacing.sm },
  errorText: { fontFamily: typography.sans, fontSize: 13, color: colors.danger },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.xs },
  lineBox: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  reviewActionArea: { alignItems: 'flex-start', gap: spacing.sm },
  reviewForm: {
    width: '100%',
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  formLabel: { fontFamily: typography.sans, fontSize: 13, fontWeight: '600', color: colors.ink },
  starRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  starBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  starBtnActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  starText: { fontFamily: typography.sans, fontSize: 12, color: colors.muted },
  starTextActive: { color: colors.accent, fontWeight: '700' },
  reviewInput: {
    minHeight: 76,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    padding: spacing.md,
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    textAlignVertical: 'top',
  },
});
