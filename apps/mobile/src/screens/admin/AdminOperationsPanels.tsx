import { Feather } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { fashionApi } from '../../api/client';
import {
  AdminConfirmModal,
  AdminPageHeader,
  AdminSearchInput,
  AdminStatCard,
} from '../../components/AdminUi';
import { AnimatedProgressTrack, InteractiveCard } from '../../components/Motion';
import {
  EditorialButton,
  FieldInput,
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
import { ALL_STAFF_PERMISSIONS } from '../../mock/seedData';
import { useApp } from '../../state/AppContext';
import {
  breakpoints,
  colors,
  iconSize,
  radius,
  shadows,
  spacing,
  typography,
} from '../../theme/tokens';
import {
  AdminAuditLog,
  AdminReview,
  EntityId,
  InventoryMovementHistory,
  Order,
  OrderStatus,
  Product,
  StaffPermission,
  User,
  Variant,
} from '../../types/api';
import {
  formatDateTime,
  formatVnd,
  getOrderStatusLabel,
  getPaymentStatusLabel,
} from '../../utils/format';

const ORDER_STEPS: OrderStatus[] = ['PENDING', 'CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERED'];

interface SkuRow {
  productId: EntityId;
  productName: string;
  variant: Variant;
}

type InventoryFilter = 'ALL' | 'OUT_OF_STOCK' | 'IN_STOCK';
type InventorySort = 'DEFAULT' | 'STOCK_ASC' | 'STOCK_DESC';

/** Tải đầy đủ các trang sản phẩm để tổng hợp và sắp xếp chính xác toàn bộ SKU tồn kho. */
async function fetchAllProductsForInventory(): Promise<Product[]> {
  const all: Product[] = [];
  let page = 1;
  const pageSize = 50;
  while (true) {
    const res = await fashionApi.listAdminProducts(page, pageSize);
    all.push(...res.items);
    if (all.length >= res.total || res.items.length === 0) {
      break;
    }
    page += 1;
  }
  return all;
}

/**
 * Màn hình Tồn kho SKU (PHASE ADMIN-03):
 * - Tải toàn bộ trang sản phẩm, mặc định đưa SKU có stockQuantity === 0 lên đầu danh sách.
 * - Hỗ trợ tìm kiếm SKU/tên sản phẩm, lọc Tất cả / Hết hàng / Còn hàng, sort tồn kho tăng/giảm.
 * - Giữ nguyên thao tác điều chỉnh tồn & lịch sử biến động tồn kho.
 */
export function AdminInventoryPanel(): React.ReactElement {
  const { handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isTable = width >= breakpoints.tablet;

  const [skuRows, setSkuRows] = useState<SkuRow[]>([]);
  const [selectedVariant, setSelectedVariant] = useState<{
    productName: string;
    variant: Variant;
  } | null>(null);
  const selectedVariantIdRef = useRef<EntityId | null>(null);
  const [history, setHistory] = useState<InventoryMovementHistory[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<InventoryFilter>('ALL');
  const [sortBy, setSortBy] = useState<InventorySort>('DEFAULT');

  const [deltaStr, setDeltaStr] = useState('5');
  const [reason, setReason] = useState('');
  const [mutating, setMutating] = useState(false);
  const [mutateError, setMutateError] = useState<string | null>(null);

  const loadVariants = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const products = await fetchAllProductsForInventory();
      const rows: SkuRow[] = [];
      for (const p of products) {
        for (const v of p.variants) {
          rows.push({ productId: p.id, productName: p.name, variant: v });
        }
      }
      // Sắp xếp nền tảng ổn định: hết hàng (= 0) lên đầu, tiếp theo theo tên sản phẩm rồi SKU
      rows.sort((a, b) => {
        const aZero = a.variant.stockQuantity === 0 ? 0 : 1;
        const bZero = b.variant.stockQuantity === 0 ? 0 : 1;
        if (aZero !== bZero) return aZero - bZero;
        const prodCmp = a.productName.localeCompare(b.productName, 'vi');
        if (prodCmp !== 0) return prodCmp;
        return a.variant.sku.localeCompare(b.variant.sku, 'vi');
      });

      setSkuRows(rows);
      const currentId = selectedVariantIdRef.current;
      if (currentId) {
        const found = rows.find((r) => r.variant.id === currentId);
        if (found) {
          setSelectedVariant({ productName: found.productName, variant: found.variant });
        }
      } else if (rows[0]) {
        selectedVariantIdRef.current = rows[0].variant.id;
        setSelectedVariant({ productName: rows[0].productName, variant: rows[0].variant });
      }
    } catch (err) {
      setLoadError(handleApiError(err, 'Không thể tải danh sách biến thể tồn kho.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  const loadHistory = useCallback(
    async (variantId: EntityId) => {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const res = await fashionApi.listInventoryAdjustments(variantId, 1, 20);
        setHistory(res.items);
      } catch (err) {
        setHistoryError(handleApiError(err, 'Không thể tải lịch sử biến động tồn.'));
      } finally {
        setHistoryLoading(false);
      }
    },
    [handleApiError],
  );

  useEffect(() => {
    void loadVariants();
  }, [loadVariants]);

  useEffect(() => {
    if (selectedVariant) {
      void loadHistory(selectedVariant.variant.id);
    }
  }, [loadHistory, selectedVariant]);

  const stats = useMemo(() => {
    const outOfStock = skuRows.filter((r) => r.variant.stockQuantity === 0).length;
    return {
      total: skuRows.length,
      outOfStock,
      inStock: skuRows.length - outOfStock,
    };
  }, [skuRows]);

  const displayedSkus = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = skuRows.filter((r) => {
      if (stockFilter === 'OUT_OF_STOCK' && r.variant.stockQuantity !== 0) return false;
      if (stockFilter === 'IN_STOCK' && r.variant.stockQuantity <= 0) return false;
      if (!q) return true;
      return (
        r.variant.sku.toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q) ||
        r.variant.color.toLowerCase().includes(q) ||
        r.variant.size.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'STOCK_ASC') {
        if (a.variant.stockQuantity !== b.variant.stockQuantity) {
          return a.variant.stockQuantity - b.variant.stockQuantity;
        }
      } else if (sortBy === 'STOCK_DESC') {
        if (a.variant.stockQuantity !== b.variant.stockQuantity) {
          return b.variant.stockQuantity - a.variant.stockQuantity;
        }
      } else {
        // Mặc định: stockQuantity === 0 lên đầu, sau đó giữ ổn định theo tên sản phẩm rồi SKU
        const aZero = a.variant.stockQuantity === 0 ? 0 : 1;
        const bZero = b.variant.stockQuantity === 0 ? 0 : 1;
        if (aZero !== bZero) return aZero - bZero;
      }
      const prodCmp = a.productName.localeCompare(b.productName, 'vi');
      if (prodCmp !== 0) return prodCmp;
      return a.variant.sku.localeCompare(b.variant.sku, 'vi');
    });
  }, [search, skuRows, sortBy, stockFilter]);

  const handleAdjust = async () => {
    if (!selectedVariant) return;
    setMutateError(null);
    const delta = Number.parseInt(deltaStr.trim(), 10);
    if (!Number.isInteger(delta) || delta === 0 || !reason.trim()) {
      setMutateError('Cần nhập số nguyên khác 0 và lý do điều chỉnh.');
      return;
    }
    setMutating(true);
    try {
      const mv = await fashionApi.adjustInventory(selectedVariant.variant.id, {
        delta,
        reason: reason.trim(),
      });
      setReason('');
      showToast('success', `Đã cập nhật tồn ${selectedVariant.variant.sku}: còn ${mv.stockQuantity}`);
      await loadVariants();
      await loadHistory(selectedVariant.variant.id);
    } catch (err) {
      setMutateError(handleApiError(err, 'Không thể điều chỉnh tồn kho.'));
      await loadVariants();
    } finally {
      setMutating(false);
    }
  };

  if (loading) return <StateCard kind="loading" title="Đang tải tồn kho toàn bộ SKU..." />;
  if (loadError) {
    return (
      <StateCard
        kind="error"
        title="Lỗi tải tồn kho"
        message={loadError}
        actionLabel="Thử lại"
        onAction={() => void loadVariants()}
      />
    );
  }

  return (
    <View style={styles.stack}>
      <AdminPageHeader
        breadcrumb="Quản lý sản phẩm / Tồn kho SKU"
        title="Tồn kho SKU"
        subtitle="Tổng hợp toàn bộ biến thể trên tất cả sản phẩm. SKU hết hàng (= 0) được ưu tiên lên đầu mặc định."
      />

      <View style={styles.statsRow}>
        <AdminStatCard label="Tổng SKU" value={stats.total} />
        <AdminStatCard label="Hết hàng (= 0)" value={stats.outOfStock} tone="danger" />
        <AdminStatCard label="Còn hàng (> 0)" value={stats.inStock} tone="accent" />
      </View>

      <View style={[styles.panel, shadows.card]}>
        <View style={styles.toolbar}>
          <AdminSearchInput
            value={search}
            onChangeText={setSearch}
            placeholder="Tìm theo mã SKU, tên sản phẩm, màu..."
          />
          <View style={styles.rowWrap}>
            {(
              [
                { key: 'ALL', label: 'Tất cả' },
                { key: 'OUT_OF_STOCK', label: 'Hết hàng' },
                { key: 'IN_STOCK', label: 'Còn hàng' },
              ] as const
            ).map((f) => (
              <Pressable
                key={f.key}
                onPress={() => setStockFilter(f.key)}
                style={[styles.miniChip, stockFilter === f.key && styles.miniChipActive]}
              >
                <Text
                  style={[styles.miniChipText, stockFilter === f.key && styles.miniChipTextActive]}
                >
                  {f.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.rowWrap}>
            {(
              [
                { key: 'DEFAULT', label: 'Hết hàng lên đầu' },
                { key: 'STOCK_ASC', label: 'Tồn tăng dần' },
                { key: 'STOCK_DESC', label: 'Tồn giảm dần' },
              ] as const
            ).map((s) => (
              <Pressable
                key={s.key}
                onPress={() => setSortBy(s.key)}
                style={[styles.miniChip, sortBy === s.key && styles.miniChipActive]}
              >
                <Text style={[styles.miniChipText, sortBy === s.key && styles.miniChipTextActive]}>
                  {s.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {displayedSkus.length === 0 ? (
          <StateCard kind="empty" title="Không có SKU phù hợp bộ lọc" />
        ) : isTable ? (
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.th, { flex: 1.4 }]}>SKU</Text>
              <Text style={[styles.th, { flex: 2 }]}>Sản phẩm</Text>
              <Text style={[styles.th, { width: 110 }]}>Size / Màu</Text>
              <Text style={[styles.th, { width: 110 }]}>Tồn kho</Text>
              <Text style={[styles.th, { width: 92, textAlign: 'right' }]}>Chọn</Text>
            </View>
            {displayedSkus.map(({ productName, variant: v }) => {
              const active = selectedVariant?.variant.id === v.id;
              const outOfStock = v.stockQuantity === 0;
              return (
                <Pressable
                  key={v.id}
                  onPress={() => {
                    selectedVariantIdRef.current = v.id;
                    setSelectedVariant({ productName, variant: v });
                    setMutateError(null);
                  }}
                  style={[
                    styles.tableRow,
                    outOfStock && styles.tableRowDanger,
                    active && styles.tableRowSelected,
                  ]}
                >
                  <Text style={[styles.cellMono, { flex: 1.4 }]} numberOfLines={1}>
                    {v.sku}
                  </Text>
                  <Text style={[styles.boldText, { flex: 2 }]} numberOfLines={1}>
                    {productName}
                  </Text>
                  <Text style={[styles.mutedText, { width: 110 }]} numberOfLines={1}>
                    {v.size} · {v.color}
                  </Text>
                  <View style={{ width: 110, alignItems: 'flex-start' }}>
                    <StatusBadge
                      label={outOfStock ? 'Hết hàng (0)' : `Còn ${v.stockQuantity}`}
                      tone={outOfStock ? 'danger' : 'success'}
                    />
                  </View>
                  <View style={{ width: 92, alignItems: 'flex-end' }}>
                    <Text style={[styles.selectLink, active && { color: colors.accent }]}>
                      {active ? 'Đang chọn' : 'Điều chỉnh'}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View style={styles.listStack}>
            {displayedSkus.map(({ productName, variant: v }) => {
              const active = selectedVariant?.variant.id === v.id;
              const outOfStock = v.stockQuantity === 0;
              return (
                <InteractiveCard
                  key={v.id}
                  onPress={() => {
                    selectedVariantIdRef.current = v.id;
                    setSelectedVariant({ productName, variant: v });
                    setMutateError(null);
                  }}
                  style={[
                    styles.rowCard,
                    outOfStock && styles.tableRowDanger,
                    active && styles.rowCardActive,
                  ]}
                >
                  <View style={styles.rowInner}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.boldText} numberOfLines={1}>
                        {v.sku} · {productName}
                      </Text>
                      <Text style={styles.mutedText}>
                        Size {v.size} · {v.color}
                      </Text>
                    </View>
                    <StatusBadge
                      label={outOfStock ? 'Hết (0)' : `Tồn: ${v.stockQuantity}`}
                      tone={outOfStock ? 'danger' : 'success'}
                    />
                  </View>
                </InteractiveCard>
              );
            })}
          </View>
        )}
      </View>

      {selectedVariant ? (
        <View style={[styles.panel, shadows.card]}>
          <View style={styles.rowBetween}>
            <Text style={styles.panelTitle}>
              Điều chỉnh tồn: {selectedVariant.variant.sku}
            </Text>
            <StatusBadge
              label={`Hiện tại: ${selectedVariant.variant.stockQuantity}`}
              tone={selectedVariant.variant.stockQuantity === 0 ? 'danger' : 'success'}
            />
          </View>
          <Text style={styles.mutedText}>{selectedVariant.productName}</Text>
          {mutateError ? <Text style={styles.errorText}>{mutateError}</Text> : null}

          <View style={styles.formGrid}>
            <View style={{ flex: 1, minWidth: 160 }}>
              <FieldInput
                label="Số lượng thay đổi (ví dụ +5 hoặc -2)"
                value={deltaStr}
                onChangeText={setDeltaStr}
                keyboardType="numbers-and-punctuation"
              />
            </View>
            <View style={{ flex: 2, minWidth: 220 }}>
              <FieldInput
                label="Lý do điều chỉnh (bắt buộc)"
                value={reason}
                onChangeText={setReason}
                placeholder="Nhập lô mới / Kiểm kê kho định kỳ"
              />
            </View>
          </View>
          <View style={styles.actionsEnd}>
            <EditorialButton
              label="Xác nhận điều chỉnh tồn"
              size="sm"
              loading={mutating}
              onPress={() => void handleAdjust()}
            />
          </View>

          <View style={styles.divider} />
          <Text style={styles.subTitle}>Lịch sử biến động tồn</Text>
          {historyLoading ? (
            <StateCard kind="loading" title="Đang tải lịch sử biến động..." />
          ) : historyError ? (
            <StateCard
              kind="error"
              title="Lỗi tải lịch sử biến động"
              message={historyError}
              actionLabel="Thử lại"
              onAction={() => void loadHistory(selectedVariant.variant.id)}
            />
          ) : history.length === 0 ? (
            <StateCard kind="empty" title="Chưa có biến động nào cho biến thể này" />
          ) : (
            <View style={styles.listStack}>
              {history.map((h) => (
                <View key={h.id} style={[styles.rowCard, styles.rowInner]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.boldText}>{h.reason}</Text>
                    <Text style={styles.mutedText}>{formatDateTime(h.createdAt)}</Text>
                  </View>
                  <StatusBadge
                    label={h.delta > 0 ? `+${h.delta}` : String(h.delta)}
                    tone={h.delta > 0 ? 'success' : 'warning'}
                  />
                </View>
              ))}
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

const ORDER_FILTERS: Array<OrderStatus | 'ALL'> = [
  'ALL',
  'PENDING',
  'CONFIRMED',
  'PACKING',
  'SHIPPING',
  'DELIVERED',
  'CANCELLED',
];

/**
 * Màn hình Đơn hàng & COD (PHASE ADMIN-03):
 * - Bảng đơn hàng desktop / card mobile gọn.
 * - Chi tiết đơn có timeline trạng thái, thông tin giao hàng, danh sách món, nút chuyển trạng thái Primary vừa phải và dialog Hủy đơn nhập lý do.
 */
export function AdminOrdersPanel(): React.ReactElement {
  const { hasStaffPermission, handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isTable = width >= breakpoints.desktop;

  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'ALL'>('ALL');
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const selectedOrderIdRef = useRef<EntityId | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Dialog hủy đơn có nhập lý do
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const canRead = hasStaffPermission('orders.read');
  const canProcess = hasStaffPermission('orders.process');

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fashionApi.listAdminOrders(
        1,
        50,
        statusFilter === 'ALL' ? undefined : statusFilter,
      );
      setOrders(page.items);
      const currentOrderId = selectedOrderIdRef.current;
      if (currentOrderId) {
        const refreshed = page.items.find((o) => o.id === currentOrderId) ?? page.items[0] ?? null;
        selectedOrderIdRef.current = refreshed?.id ?? null;
        setSelectedOrder(refreshed);
      } else {
        const first = page.items[0] ?? null;
        selectedOrderIdRef.current = first?.id ?? null;
        setSelectedOrder(first);
      }
    } catch (err) {
      setError(handleApiError(err, 'Không thể tải danh sách đơn hàng.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError, statusFilter]);

  useEffect(() => {
    if (canRead) {
      void loadOrders();
    } else {
      setLoading(false);
    }
  }, [canRead, loadOrders]);

  if (!canRead) {
    return (
      <StateCard
        kind="error"
        title="403 — Thiếu quyền orders.read"
        message="Theo RBAC v1, tài khoản chỉ có orders.process không được mở danh sách hoặc chi tiết đơn hàng."
      />
    );
  }

  const handleAdvance = async (order: Order, nextStatus: 'CONFIRMED' | 'PACKING' | 'SHIPPING') => {
    setActionBusy(true);
    try {
      const updated = await fashionApi.advanceAdminOrder(order.id, { status: nextStatus });
      setSelectedOrder(updated);
      showToast('success', `Đơn #${order.id} → ${nextStatus}`);
      await loadOrders();
    } catch (err) {
      showToast('error', handleApiError(err));
      await loadOrders();
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDeliveryCod = async (order: Order) => {
    setActionBusy(true);
    try {
      const updated = await fashionApi.confirmDeliveryAndCod(order.id);
      setSelectedOrder(updated);
      showToast('success', `Đơn #${order.id} đã giao và thu COD mô phỏng (PAID).`);
      await loadOrders();
    } catch (err) {
      showToast('error', handleApiError(err));
      await loadOrders();
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmCancelOrder = async () => {
    if (!selectedOrder) return;
    if (!cancelReason.trim()) {
      showToast('error', 'Vui lòng nhập lý do hủy đơn.');
      return;
    }
    setActionBusy(true);
    try {
      const updated = await fashionApi.cancelAdminOrder(selectedOrder.id, {
        reason: cancelReason.trim(),
      });
      setCancelReason('');
      setCancelModalOpen(false);
      setSelectedOrder(updated);
      showToast('info', `Đã hủy đơn #${selectedOrder.id} và hoàn tồn kho.`);
      await loadOrders();
    } catch (err) {
      showToast('error', handleApiError(err));
      await loadOrders();
    } finally {
      setActionBusy(false);
    }
  };

  const nextStepMap: Record<string, 'CONFIRMED' | 'PACKING' | 'SHIPPING' | undefined> = {
    PENDING: 'CONFIRMED',
    CONFIRMED: 'PACKING',
    PACKING: 'SHIPPING',
  };

  const selectedStepIdx = selectedOrder ? ORDER_STEPS.indexOf(selectedOrder.status) : 0;
  const selectedProgress =
    selectedOrder?.status === 'CANCELLED' ? 1 : (selectedStepIdx + 1) / ORDER_STEPS.length;

  return (
    <View style={styles.stack}>
      <AdminPageHeader
        breadcrumb="Quản lý bán hàng / Đơn hàng & COD"
        title="Đơn hàng & COD"
        subtitle="Theo dõi hàng đợi xử lý đơn hàng, timeline giao vận và xác nhận thu COD mô phỏng."
      />

      <View style={[styles.panel, shadows.card]}>
        <View style={styles.rowWrap}>
          {ORDER_FILTERS.map((st) => (
            <Pressable
              key={st}
              onPress={() => setStatusFilter(st)}
              style={[styles.miniChip, statusFilter === st && styles.miniChipActive]}
            >
              <Text style={[styles.miniChipText, statusFilter === st && styles.miniChipTextActive]}>
                {st}
              </Text>
            </Pressable>
          ))}
        </View>

        {loading ? (
          <StateCard kind="loading" title="Đang tải đơn hàng..." />
        ) : error ? (
          <StateCard
            kind="error"
            title="Lỗi tải danh sách đơn"
            message={error}
            actionLabel="Thử lại"
            onAction={() => void loadOrders()}
          />
        ) : orders.length === 0 ? (
          <StateCard kind="empty" title="Không có đơn hàng ở trạng thái này" />
        ) : isTable ? (
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.th, { width: 76 }]}>Mã đơn</Text>
              <Text style={[styles.th, { flex: 1.6 }]}>Khách hàng</Text>
              <Text style={[styles.th, { width: 140 }]}>Thời gian</Text>
              <Text style={[styles.th, { width: 112 }]}>Tổng tiền</Text>
              <Text style={[styles.th, { width: 108 }]}>Trạng thái</Text>
              <Text style={[styles.th, { width: 92 }]}>COD</Text>
              <Text style={[styles.th, { width: 100, textAlign: 'right' }]}>Chi tiết</Text>
            </View>
            {orders.map((o) => {
              const active = selectedOrder?.id === o.id;
              return (
                <View key={o.id} style={[styles.tableRow, active && styles.tableRowSelected]}>
                  <Text style={[styles.boldText, { width: 76 }]}>#{o.id}</Text>
                  <View style={{ flex: 1.6, minWidth: 0 }}>
                    <Text style={styles.boldText} numberOfLines={1}>
                      {o.address.name}
                    </Text>
                    <Text style={styles.mutedText} numberOfLines={1}>
                      {o.address.phone}
                    </Text>
                  </View>
                  <Text style={[styles.mutedText, { width: 140 }]} numberOfLines={1}>
                    {formatDateTime(o.createdAt)}
                  </Text>
                  <Text style={[styles.boldText, { width: 112 }]}>{formatVnd(o.total)}</Text>
                  <View style={{ width: 108, alignItems: 'flex-start' }}>
                    <StatusBadge
                      label={o.status}
                      tone={o.status === 'CANCELLED' ? 'danger' : 'accent'}
                    />
                  </View>
                  <View style={{ width: 92, alignItems: 'flex-start' }}>
                    <StatusBadge
                      label={o.paymentStatus}
                      tone={o.paymentStatus === 'PAID' ? 'success' : 'warning'}
                    />
                  </View>
                  <View style={{ width: 100, alignItems: 'flex-end' }}>
                    <EditorialButton
                      label={active ? 'Đang xem' : 'Xem chi tiết'}
                      variant={active ? 'primary' : 'secondary'}
                      size="sm"
                      onPress={() => {
                        selectedOrderIdRef.current = o.id;
                        setSelectedOrder(o);
                      }}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.listStack}>
            {orders.map((o) => (
              <InteractiveCard
                key={o.id}
                onPress={() => {
                  selectedOrderIdRef.current = o.id;
                  setSelectedOrder(o);
                }}
                style={[styles.rowCard, selectedOrder?.id === o.id && styles.rowCardActive]}
              >
                <View style={styles.rowInner}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.boldText} numberOfLines={1}>
                      Đơn #{o.id} · {o.address.name}
                    </Text>
                    <Text style={styles.mutedText} numberOfLines={1}>
                      {formatDateTime(o.createdAt)} · {formatVnd(o.total)}
                    </Text>
                  </View>
                  <StatusBadge
                    label={o.status}
                    tone={o.status === 'CANCELLED' ? 'danger' : 'accent'}
                  />
                  <StatusBadge
                    label={o.paymentStatus}
                    tone={o.paymentStatus === 'PAID' ? 'success' : 'warning'}
                  />
                </View>
              </InteractiveCard>
            ))}
          </View>
        )}
      </View>

      {selectedOrder ? (
        <View style={[styles.panel, shadows.card]}>
          <View style={styles.rowBetween}>
            <Text style={styles.panelTitle}>Chi tiết đơn #{selectedOrder.id}</Text>
            <View style={styles.rowWrap}>
              <StatusBadge
                label={getOrderStatusLabel(selectedOrder.status)}
                tone={selectedOrder.status === 'CANCELLED' ? 'danger' : 'accent'}
              />
              <StatusBadge
                label={getPaymentStatusLabel(selectedOrder.paymentStatus)}
                tone={selectedOrder.paymentStatus === 'PAID' ? 'success' : 'warning'}
              />
            </View>
          </View>

          {/* Timeline trạng thái */}
          {selectedOrder.status === 'CANCELLED' ? (
            <View style={styles.cancelBanner}>
              <Text style={[styles.boldText, { color: colors.danger }]}>Đơn hàng đã hủy</Text>
              {selectedOrder.cancelReason ? (
                <Text style={styles.mutedText}>Lý do: {selectedOrder.cancelReason}</Text>
              ) : null}
            </View>
          ) : (
            <View style={{ gap: spacing.xs }}>
              <AnimatedProgressTrack progress={selectedProgress} color={colors.accent} />
              <View style={styles.timelineRow}>
                {ORDER_STEPS.map((step, idx) => {
                  const reached = idx <= selectedStepIdx;
                  return (
                    <View key={step} style={styles.timelineStep}>
                      <View style={[styles.timelineDot, reached && styles.timelineDotActive]} />
                      <Text
                        style={[styles.timelineLabel, reached && styles.timelineLabelActive]}
                        numberOfLines={1}
                      >
                        {step}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          )}

          {/* Thông tin giao hàng */}
          <View style={styles.shippingBox}>
            <Text style={styles.subTitle}>Thông tin giao hàng</Text>
            <Text style={styles.boldText}>
              {selectedOrder.address.name} · {selectedOrder.address.phone}
            </Text>
            <Text style={styles.mutedText}>{selectedOrder.address.addressText}</Text>
          </View>

          {/* Danh sách món */}
          <View style={{ gap: spacing.xs }}>
            <Text style={styles.subTitle}>Sản phẩm trong đơn ({selectedOrder.items.length})</Text>
            {selectedOrder.items.map((item) => (
              <View key={item.id} style={styles.orderItemRow}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.boldText} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.mutedText}>
                    {item.sku} · {item.size}/{item.color} · {formatVnd(item.unitPrice)} ×{' '}
                    {item.quantity}
                  </Text>
                </View>
                <Text style={styles.boldText}>{formatVnd(item.lineTotal)}</Text>
              </View>
            ))}
            <View style={styles.rowBetween}>
              <Text style={styles.mutedText}>Tạm tính + Phí vận chuyển</Text>
              <Text style={styles.mutedText}>
                {formatVnd(selectedOrder.subtotal)} + {formatVnd(selectedOrder.shippingFee)}
              </Text>
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.subTitle}>Tổng thanh toán</Text>
              <Text style={[styles.subTitle, { color: colors.accent }]}>
                {formatVnd(selectedOrder.total)}
              </Text>
            </View>
          </View>

          {canProcess ? (
            <View style={styles.orderActionsRow}>
              {nextStepMap[selectedOrder.status] ? (
                <EditorialButton
                  label={`Chuyển sang ${nextStepMap[selectedOrder.status]}`}
                  size="sm"
                  loading={actionBusy}
                  onPress={() =>
                    void handleAdvance(selectedOrder, nextStepMap[selectedOrder.status]!)
                  }
                />
              ) : null}

              {selectedOrder.status === 'SHIPPING' ? (
                <EditorialButton
                  label="Xác nhận đã giao & thu COD (PAID)"
                  size="sm"
                  loading={actionBusy}
                  onPress={() => void handleConfirmDeliveryCod(selectedOrder)}
                />
              ) : null}

              {['PENDING', 'CONFIRMED', 'PACKING'].includes(selectedOrder.status) ? (
                <EditorialButton
                  label="Hủy đơn & hoàn tồn"
                  variant="danger"
                  size="sm"
                  disabled={actionBusy}
                  onPress={() => {
                    setCancelReason('');
                    setCancelModalOpen(true);
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Dialog xác nhận hủy đơn có nhập lý do */}
      <Modal
        visible={cancelModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => (actionBusy ? undefined : setCancelModalOpen(false))}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => (actionBusy ? undefined : setCancelModalOpen(false))}
          />
          <View style={[styles.modalCard, shadows.lifted]}>
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>
                Xác nhận hủy đơn #{selectedOrder?.id ?? ''}
              </Text>
              <Pressable
                onPress={() => (actionBusy ? undefined : setCancelModalOpen(false))}
                style={styles.modalClose}
                accessibilityRole="button"
                accessibilityLabel="Đóng hộp thoại hủy đơn"
              >
                <Feather name="x" size={iconSize.sm} color={colors.muted} />
              </Pressable>
            </View>
            <Text style={styles.mutedText}>
              Hủy đơn trước trạng thái SHIPPING sẽ hoàn lại tồn kho tương ứng. Vui lòng nhập lý do hủy đơn.
            </Text>
            <TextInput
              value={cancelReason}
              onChangeText={setCancelReason}
              placeholder="Ví dụ: Khách yêu cầu đổi mẫu / Sai thông tin giao hàng..."
              placeholderTextColor={colors.muted}
              style={styles.inlineInput}
              multiline
            />
            <View style={styles.actionsEnd}>
              <EditorialButton
                label="Đóng"
                variant="secondary"
                size="sm"
                disabled={actionBusy}
                onPress={() => setCancelModalOpen(false)}
              />
              <EditorialButton
                label="Xác nhận hủy đơn"
                variant="danger"
                size="sm"
                loading={actionBusy}
                onPress={() => void handleConfirmCancelOrder()}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/**
 * Màn hình Kiểm duyệt đánh giá (PHASE ADMIN-04):
 * - Bảng desktop / card mobile gọn, giữ nguyên logic ẩn/hiện moderateReview.
 * - Nhật ký Audit kiểm duyệt hiển thị bảng gọn hoặc empty state gọn (không tạo log giả).
 */
export function AdminReviewsPanel(): React.ReactElement {
  const { handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isTable = width >= breakpoints.tablet;

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'VISIBLE' | 'HIDDEN'>('ALL');
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fashionApi.listAdminReviews(
        1,
        50,
        statusFilter === 'ALL' ? undefined : statusFilter,
      );
      setReviews(page.items);
      setAuditLogs(fashionApi.listAuditLogs().filter((l) => l.targetType === 'review'));
    } catch (err) {
      setError(handleApiError(err, 'Không thể tải danh sách đánh giá.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError, statusFilter]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  const handleModerate = async (rev: AdminReview) => {
    const nextStatus = rev.status === 'VISIBLE' ? 'HIDDEN' : 'VISIBLE';
    try {
      await fashionApi.moderateReview(rev.id, { status: nextStatus });
      showToast('success', `Đánh giá #${rev.id} → ${nextStatus} (đã ghi audit).`);
      await loadReviews();
    } catch (err) {
      showToast('error', handleApiError(err));
    }
  };

  if (loading) return <StateCard kind="loading" title="Đang tải kiểm duyệt đánh giá..." />;
  if (error) {
    return (
      <StateCard
        kind="error"
        title="Không thể truy cập kiểm duyệt đánh giá"
        message={error}
        actionLabel="Thử lại"
        onAction={() => void loadReviews()}
      />
    );
  }

  return (
    <View style={styles.stack}>
      <AdminPageHeader
        breadcrumb="Quản trị / Kiểm duyệt đánh giá"
        title="Kiểm duyệt đánh giá"
        subtitle="Ẩn/hiện đánh giá vi phạm trong khi vẫn giữ nguyên nội dung gốc và ghi nhận nhật ký audit."
      />

      <View style={[styles.panel, shadows.card]}>
        <View style={styles.rowWrap}>
          {(['ALL', 'VISIBLE', 'HIDDEN'] as const).map((st) => (
            <Pressable
              key={st}
              onPress={() => setStatusFilter(st)}
              style={[styles.miniChip, statusFilter === st && styles.miniChipActive]}
            >
              <Text style={[styles.miniChipText, statusFilter === st && styles.miniChipTextActive]}>
                {st}
              </Text>
            </Pressable>
          ))}
        </View>

        {reviews.length === 0 ? (
          <StateCard kind="empty" title="Không có đánh giá phù hợp bộ lọc" />
        ) : isTable ? (
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.th, { width: 72 }]}>ID / SP</Text>
              <Text style={[styles.th, { width: 64 }]}>Sao</Text>
              <Text style={[styles.th, { flex: 2 }]}>Nội dung</Text>
              <Text style={[styles.th, { width: 130 }]}>Thời gian</Text>
              <Text style={[styles.th, { width: 92 }]}>Trạng thái</Text>
              <Text style={[styles.th, { width: 96, textAlign: 'right' }]}>Hành động</Text>
            </View>
            {reviews.map((r) => (
              <View key={r.id} style={styles.tableRow}>
                <View style={{ width: 72 }}>
                  <Text style={styles.boldText}>#{r.id}</Text>
                  <Text style={styles.mutedText}>SP #{r.productId}</Text>
                </View>
                <Text style={[styles.boldText, { width: 64 }]}>{r.rating}/5 ★</Text>
                <View style={{ flex: 2, minWidth: 0, gap: 2 }}>
                  <Text style={styles.bodyText} numberOfLines={2}>
                    {r.content}
                  </Text>
                  <Text style={styles.mutedText}>
                    User #{r.userId} · OrderItem #{r.orderItemId}
                  </Text>
                </View>
                <Text style={[styles.mutedText, { width: 130 }]} numberOfLines={1}>
                  {formatDateTime(r.createdAt)}
                </Text>
                <View style={{ width: 92, alignItems: 'flex-start' }}>
                  <StatusBadge
                    label={r.status}
                    tone={r.status === 'VISIBLE' ? 'success' : 'warning'}
                  />
                </View>
                <View style={{ width: 96, alignItems: 'flex-end' }}>
                  <EditorialButton
                    label={r.status === 'VISIBLE' ? 'Ẩn' : 'Hiện lại'}
                    variant="secondary"
                    size="sm"
                    onPress={() => void handleModerate(r)}
                  />
                </View>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.listStack}>
            {reviews.map((r) => (
              <View key={r.id} style={styles.rowCard}>
                <View style={[styles.rowBetween, { marginBottom: 4 }]}>
                  <Text style={styles.boldText}>
                    Review #{r.id} · SP #{r.productId} · {r.rating}/5 ★
                  </Text>
                  <StatusBadge
                    label={r.status}
                    tone={r.status === 'VISIBLE' ? 'success' : 'warning'}
                  />
                </View>
                <Text style={styles.bodyText}>{r.content}</Text>
                <View style={[styles.rowBetween, { marginTop: 6 }]}>
                  <Text style={styles.mutedText}>
                    User #{r.userId} · {formatDateTime(r.createdAt)}
                  </Text>
                  <EditorialButton
                    label={r.status === 'VISIBLE' ? 'Ẩn' : 'Hiện lại'}
                    variant="secondary"
                    size="sm"
                    onPress={() => void handleModerate(r)}
                  />
                </View>
              </View>
            ))}
          </View>
        )}
      </View>

      <View style={[styles.panel, shadows.card]}>
        <Text style={styles.panelTitle}>Nhật ký Audit kiểm duyệt ({auditLogs.length})</Text>
        {auditLogs.length === 0 ? (
          <StateCard kind="empty" title="Chưa có thao tác kiểm duyệt nào được ghi" />
        ) : (
          <AuditLogsTable logs={auditLogs} isTable={isTable} />
        )}
      </View>
    </View>
  );
}

/**
 * Màn hình Tài khoản & RBAC (PHASE ADMIN-04):
 * - Bảng User gọn: Email không tràn layout, Role badge, Trạng thái Active/Locked, nút Khóa/Mở khóa có xác nhận.
 * - Phân quyền Staff giữ nguyên chính sách hiện có.
 * - Bảng Audit Logs gọn khi có dữ liệu, empty state gọn khi rỗng.
 */
export function AdminUsersPanel(): React.ReactElement {
  const { handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isTable = width >= breakpoints.tablet;

  const [users, setUsers] = useState<User[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [confirmUser, setConfirmUser] = useState<User | null>(null);
  const [toggling, setToggling] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fashionApi.listAdminUsers(1, 50);
      setUsers(page.items);
      setAuditLogs(fashionApi.listAuditLogs());
    } catch (err) {
      setError(handleApiError(err, 'Không thể tải danh sách tài khoản.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleConfirmToggleAccount = async () => {
    if (!confirmUser) return;
    const nextStatus = confirmUser.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    setToggling(true);
    try {
      await fashionApi.setAccountStatus(confirmUser.id, { status: nextStatus });
      showToast('success', `Tài khoản ${confirmUser.email} → ${nextStatus}`);
      setConfirmUser(null);
      await loadUsers();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setToggling(false);
    }
  };

  const handleToggleStaffPerm = async (target: User, perm: StaffPermission) => {
    const current = target.permissions ?? [];
    const next = current.includes(perm) ? current.filter((p) => p !== perm) : [...current, perm];
    try {
      await fashionApi.setStaffPermissions(target.id, next);
      showToast('success', `Đã cập nhật quyền Staff cho ${target.email}.`);
      await loadUsers();
    } catch (err) {
      showToast('error', handleApiError(err));
    }
  };

  if (loading) return <StateCard kind="loading" title="Đang tải danh sách tài khoản..." />;
  if (error) {
    return (
      <StateCard
        kind="error"
        title="Không thể truy cập quản lý tài khoản"
        message={error}
        actionLabel="Thử lại"
        onAction={() => void loadUsers()}
      />
    );
  }

  return (
    <View style={styles.stack}>
      <AdminPageHeader
        breadcrumb="Quản trị / Tài khoản & RBAC"
        title="Tài khoản & Phân quyền RBAC"
        subtitle="Quy trình tạo Admin nằm ngoài màn hình này (AC-11). Khóa tài khoản sẽ thu hồi phiên ngay lập tức."
      />

      <View style={[styles.panel, shadows.card]}>
        {isTable ? (
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.th, { width: 56 }]}>ID</Text>
              <Text style={[styles.th, { flex: 2 }]}>Email</Text>
              <Text style={[styles.th, { width: 96 }]}>Vai trò</Text>
              <Text style={[styles.th, { width: 100 }]}>Trạng thái</Text>
              <Text style={[styles.th, { width: 112, textAlign: 'right' }]}>Hành động</Text>
            </View>
            {users.map((u) => (
              <View key={u.id} style={styles.userTableBlock}>
                <View style={styles.tableRow}>
                  <Text style={[styles.cellMono, { width: 56 }]}>#{u.id}</Text>
                  <View style={{ flex: 2, minWidth: 0 }}>
                    <Text style={styles.boldText} numberOfLines={1} ellipsizeMode="middle">
                      {u.email}
                    </Text>
                  </View>
                  <View style={{ width: 96, alignItems: 'flex-start' }}>
                    <StatusBadge
                      label={u.role}
                      tone={u.role === 'ADMIN' ? 'accent' : u.role === 'STAFF' ? 'warning' : 'neutral'}
                    />
                  </View>
                  <View style={{ width: 100, alignItems: 'flex-start' }}>
                    <StatusBadge
                      label={u.status}
                      tone={u.status === 'ACTIVE' ? 'success' : 'danger'}
                    />
                  </View>
                  <View style={{ width: 112, alignItems: 'flex-end' }}>
                    {u.role !== 'ADMIN' ? (
                      <EditorialButton
                        label={u.status === 'ACTIVE' ? 'Khóa' : 'Mở khóa'}
                        variant={u.status === 'ACTIVE' ? 'danger' : 'secondary'}
                        size="sm"
                        onPress={() => setConfirmUser(u)}
                      />
                    ) : (
                      <Text style={styles.mutedText}>Bảo vệ</Text>
                    )}
                  </View>
                </View>

                {u.role === 'STAFF' ? (
                  <View style={styles.staffPermRow}>
                    <Text style={styles.mutedText}>Quyền RBAC v1 (chạm để cấp/thu hồi):</Text>
                    <View style={styles.rowWrap}>
                      {ALL_STAFF_PERMISSIONS.map((perm) => {
                        const granted = Boolean(u.permissions?.includes(perm));
                        return (
                          <Pressable
                            key={perm}
                            onPress={() => void handleToggleStaffPerm(u, perm)}
                            style={[styles.miniChip, granted && styles.miniChipActive]}
                          >
                            <Text style={[styles.miniChipText, granted && styles.miniChipTextActive]}>
                              {granted ? '✓ ' : ''}
                              {perm}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.listStack}>
            {users.map((u) => (
              <View key={u.id} style={styles.userCard}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.boldText} numberOfLines={1} ellipsizeMode="middle">
                      #{u.id} · {u.email}
                    </Text>
                  </View>
                </View>
                <View style={styles.rowBetween}>
                  <View style={styles.rowWrap}>
                    <StatusBadge
                      label={u.role}
                      tone={u.role === 'ADMIN' ? 'accent' : u.role === 'STAFF' ? 'warning' : 'neutral'}
                    />
                    <StatusBadge
                      label={u.status}
                      tone={u.status === 'ACTIVE' ? 'success' : 'danger'}
                    />
                  </View>
                  {u.role !== 'ADMIN' ? (
                    <EditorialButton
                      label={u.status === 'ACTIVE' ? 'Khóa' : 'Mở khóa'}
                      variant={u.status === 'ACTIVE' ? 'danger' : 'secondary'}
                      size="sm"
                      onPress={() => setConfirmUser(u)}
                    />
                  ) : null}
                </View>

                {u.role === 'STAFF' ? (
                  <View style={styles.permSection}>
                    <Text style={styles.mutedText}>Quyền RBAC v1 (chạm để cấp/thu hồi):</Text>
                    <View style={styles.rowWrap}>
                      {ALL_STAFF_PERMISSIONS.map((perm) => {
                        const granted = Boolean(u.permissions?.includes(perm));
                        return (
                          <Pressable
                            key={perm}
                            onPress={() => void handleToggleStaffPerm(u, perm)}
                            style={[styles.miniChip, granted && styles.miniChipActive]}
                          >
                            <Text style={[styles.miniChipText, granted && styles.miniChipTextActive]}>
                              {granted ? '✓ ' : ''}
                              {perm}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </View>

      <View style={[styles.panel, shadows.card]}>
        <Text style={styles.panelTitle}>Admin Audit Logs ({auditLogs.length})</Text>
        {auditLogs.length === 0 ? (
          <StateCard
            kind="empty"
            title="Chưa có nhật ký Audit"
            message="Các thao tác khóa/mở khóa tài khoản, phân quyền hoặc kiểm duyệt sẽ được ghi nhận tại đây."
          />
        ) : (
          <AuditLogsTable logs={auditLogs.slice(0, 12)} isTable={isTable} />
        )}
      </View>

      <AdminConfirmModal
        visible={Boolean(confirmUser)}
        title={
          confirmUser?.status === 'ACTIVE'
            ? 'Xác nhận khóa tài khoản'
            : 'Xác nhận mở khóa tài khoản'
        }
        message={
          confirmUser?.status === 'ACTIVE'
            ? 'Tài khoản bị khóa sẽ bị thu hồi phiên đăng nhập ngay lập tức và không thể truy cập hệ thống.'
            : 'Tài khoản sẽ được kích hoạt lại để đăng nhập bình thường.'
        }
        targetLabel={confirmUser ? `#${confirmUser.id} · ${confirmUser.email} (${confirmUser.role})` : undefined}
        confirmLabel={confirmUser?.status === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở khóa'}
        tone={confirmUser?.status === 'ACTIVE' ? 'danger' : 'primary'}
        loading={toggling}
        onCancel={() => setConfirmUser(null)}
        onConfirm={() => void handleConfirmToggleAccount()}
      />
    </View>
  );
}

/** Bảng Audit Logs dùng chung cho Tài khoản và Kiểm duyệt đánh giá. */
function AuditLogsTable({
  logs,
  isTable,
}: {
  logs: AdminAuditLog[];
  isTable: boolean;
}): React.ReactElement {
  if (!isTable) {
    return (
      <View style={styles.listStack}>
        {logs.map((log) => (
          <View key={log.id} style={styles.rowCard}>
            <Text style={styles.boldText} numberOfLines={1}>
              {log.action} · {log.targetType}#{log.targetId}
            </Text>
            <Text style={styles.mutedText}>
              Actor #{log.actorUserId} · {formatDateTime(log.createdAt)}
            </Text>
            <Text style={styles.cellMono} numberOfLines={2}>
              {JSON.stringify(log.metadata)}
            </Text>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={styles.table}>
      <View style={styles.tableHeader}>
        <Text style={[styles.th, { width: 136 }]}>Thời gian</Text>
        <Text style={[styles.th, { width: 84 }]}>Actor</Text>
        <Text style={[styles.th, { flex: 1.2 }]}>Hành động</Text>
        <Text style={[styles.th, { width: 110 }]}>Đối tượng</Text>
        <Text style={[styles.th, { flex: 1.8 }]}>Chi tiết</Text>
      </View>
      {logs.map((log) => (
        <View key={log.id} style={styles.tableRow}>
          <Text style={[styles.mutedText, { width: 136 }]} numberOfLines={1}>
            {formatDateTime(log.createdAt)}
          </Text>
          <Text style={[styles.cellMono, { width: 84 }]}>#{log.actorUserId}</Text>
          <Text style={[styles.boldText, { flex: 1.2 }]} numberOfLines={1}>
            {log.action}
          </Text>
          <Text style={[styles.cellMono, { width: 110 }]} numberOfLines={1}>
            {log.targetType}#{log.targetId}
          </Text>
          <Text style={[styles.cellMono, { flex: 1.8 }]} numberOfLines={1}>
            {JSON.stringify(log.metadata)}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  statsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  panel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  panelTitle: { fontFamily: typography.serif, fontSize: 18, fontWeight: '700', color: colors.ink },
  subTitle: { fontFamily: typography.sans, fontSize: 14, fontWeight: '700', color: colors.ink },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  listStack: { gap: spacing.sm },
  table: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceSoft,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  th: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  tableRowDanger: { backgroundColor: colors.dangerSoft },
  tableRowSelected: { backgroundColor: colors.accentSoft },
  userTableBlock: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  staffPermRow: {
    backgroundColor: colors.surfaceSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  selectLink: { fontFamily: typography.sans, fontSize: 12, fontWeight: '700', color: colors.muted },
  rowCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
  },
  rowInner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowCardActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  userCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
    gap: spacing.sm,
  },
  permSection: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  boldText: { fontFamily: typography.sans, fontSize: 13, fontWeight: '600', color: colors.ink },
  bodyText: { fontFamily: typography.sans, fontSize: 13, color: colors.ink, lineHeight: 19 },
  mutedText: { fontFamily: typography.sans, fontSize: 12, color: colors.muted },
  cellMono: { fontFamily: typography.mono, fontSize: 12, color: colors.muted },
  errorText: { fontFamily: typography.sans, fontSize: 13, color: colors.danger },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.xs },
  miniChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  miniChipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  miniChipText: { fontFamily: typography.sans, fontSize: 12, color: colors.ink },
  miniChipTextActive: { color: colors.accent, fontWeight: '700' },
  formGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  actionsEnd: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  timelineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.xs,
    marginTop: 4,
  },
  timelineStep: { flex: 1, alignItems: 'center', gap: 4 },
  timelineDot: {
    width: 8,
    height: 8,
    borderRadius: 99,
    backgroundColor: colors.borderStrong,
  },
  timelineDotActive: { backgroundColor: colors.accent },
  timelineLabel: { fontFamily: typography.sans, fontSize: 10, color: colors.muted },
  timelineLabelActive: { color: colors.accent, fontWeight: '700' },
  cancelBanner: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.sm,
    padding: spacing.sm,
    gap: 2,
  },
  shippingBox: {
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 4,
  },
  orderItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  orderActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  modalTitle: { fontFamily: typography.serif, fontSize: 18, fontWeight: '700', color: colors.ink },
  modalClose: {
    width: 30,
    height: 30,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  inlineInput: {
    minHeight: 72,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    textAlignVertical: 'top',
  },
});
