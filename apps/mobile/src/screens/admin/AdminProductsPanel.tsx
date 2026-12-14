import { Feather } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { fashionApi } from '../../api/client';
import {
  AdminActionMenu,
  AdminConfirmModal,
  AdminPageHeader,
  AdminSearchInput,
  AdminStatCard,
} from '../../components/AdminUi';
import {
  EditorialButton,
  FieldInput,
  GarmentArtwork,
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
import { mockServer } from '../../mock/mockServer';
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
  CatalogStatus,
  Category,
  EntityId,
  ExtractedGarmentResult,
  ExtractTargetMode,
  Product,
  ProductImage,
  UploadFileInput,
  Variant,
} from '../../types/api';
import { formatVnd } from '../../utils/format';

type ProductStatusFilter = 'ALL' | CatalogStatus;
type ProductSortKey = 'NEWEST' | 'NAME_ASC' | 'NAME_DESC' | 'STOCK_ASC' | 'STOCK_DESC';
type DetailTab = 'general' | 'variants' | 'images' | 'ghost';

const PAGE_SIZE = 10;

function getTotalStock(product: Product): number {
  return product.variants.reduce((sum, v) => sum + v.stockQuantity, 0);
}

function getPriceRangeLabel(product: Product): string {
  if (product.variants.length === 0) return '—';
  const prices = product.variants.map((v) => Number.parseFloat(v.price)).filter((n) => !Number.isNaN(n));
  if (prices.length === 0) return '—';
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  if (min === max) return formatVnd(min.toFixed(2));
  return `${formatVnd(min.toFixed(2))} – ${formatVnd(max.toFixed(2))}`;
}

/** Tải toàn bộ trang sản phẩm admin để tìm kiếm, lọc, sắp xếp và phân trang chính xác. */
async function fetchAllAdminProducts(): Promise<Product[]> {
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
 * Màn hình quản trị Sản phẩm độc lập:
 * - Danh sách dạng bảng desktop / card mobile, giữ nguyên filter/search/sort/page khi mở chi tiết.
 * - Chi tiết Sản phẩm chia 4 tab: Thông tin chung, Biến thể SKU, Ảnh sản phẩm, AI Ghost Mannequin.
 */
export function AdminProductsPanel(): React.ReactElement {
  const { user, handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isAdmin = user?.role === 'ADMIN';
  const isTable = width >= breakpoints.desktop;
  const isTabletUp = width >= breakpoints.tablet;

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filter / Search / Sort / Pagination (giữ nguyên khi mở chi tiết rồi quay lại)
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProductStatusFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<EntityId | 'ALL'>('ALL');
  const [sortBy, setSortBy] = useState<ProductSortKey>('NEWEST');
  const [page, setPage] = useState(1);

  // Chi tiết sản phẩm
  const [selectedProductId, setSelectedProductId] = useState<EntityId | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('general');
  const [variants, setVariants] = useState<Variant[]>([]);
  const [images, setImages] = useState<ProductImage[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // Modal tạo sản phẩm mới
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCatId, setNewCatId] = useState<EntityId>('1');
  const [newStatus, setNewStatus] = useState<CatalogStatus>('ACTIVE');
  const [creating, setCreating] = useState(false);

  // Tab 1: Thông tin chung
  const [editName, setEditName] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCatId, setEditCatId] = useState<EntityId>('1');
  const [editStatus, setEditStatus] = useState<CatalogStatus>('ACTIVE');
  const [savingGeneral, setSavingGeneral] = useState(false);

  // Tab 2: Biến thể SKU
  const [varSku, setVarSku] = useState('');
  const [varSize, setVarSize] = useState('M');
  const [varColor, setVarColor] = useState('Đen');
  const [varPrice, setVarPrice] = useState('450000.00');
  const [varSaving, setVarSaving] = useState(false);
  const [deleteVariantTarget, setDeleteVariantTarget] = useState<Variant | null>(null);
  const [deletingVariant, setDeletingVariant] = useState(false);

  // Tab 3: Ảnh sản phẩm
  const [imgKey, setImgKey] = useState('garments/linen-ivory.jpg');
  const [imgAlt, setImgAlt] = useState('');
  const [imgSaving, setImgSaving] = useState(false);
  const [showStorageKeyForm, setShowStorageKeyForm] = useState(false);

  // Tab 4: AI Ghost Mannequin
  const [extractSource, setExtractSource] = useState<{
    previewUri: string;
    uploadFile: UploadFileInput;
  } | null>(null);
  const [extractMode, setExtractMode] = useState<ExtractTargetMode>('full');
  const [extractPrompt, setExtractPrompt] = useState('');
  const [extractBusy, setExtractBusy] = useState(false);
  const [extractedResult, setExtractedResult] = useState<ExtractedGarmentResult | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Xác nhận xóa sản phẩm
  const [deleteProductTarget, setDeleteProductTarget] = useState<Product | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catList, allProducts] = await Promise.all([
        fashionApi.listAdminCategories(),
        fetchAllAdminProducts(),
      ]);
      setCategories(catList);
      setProducts(allProducts);
      if (catList[0]) {
        setNewCatId((prev) => prev || catList[0].id);
      }
    } catch (err) {
      setError(handleApiError(err, 'Không thể tải danh sách sản phẩm.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  const loadProductChildren = useCallback(
    async (pid: EntityId) => {
      setDetailLoading(true);
      try {
        const [vList, imgList] = await Promise.all([
          isAdmin ? fashionApi.listAdminVariants(pid) : Promise.resolve([]),
          fashionApi.listAdminImages(pid),
        ]);
        setVariants(vList);
        setImages(imgList);
      } catch (err) {
        showToast('error', handleApiError(err));
      } finally {
        setDetailLoading(false);
      }
    },
    [handleApiError, isAdmin, showToast],
  );

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  useEffect(() => {
    if (selectedProduct) {
      setEditName(selectedProduct.name);
      setEditSlug(selectedProduct.slug);
      setEditDesc(selectedProduct.description);
      setEditCatId(selectedProduct.categoryId);
      setEditStatus(selectedProduct.status);
      void loadProductChildren(selectedProduct.id);
    }
  }, [loadProductChildren, selectedProduct]);

  const categoryMap = useMemo(() => {
    const map = new Map<EntityId, string>();
    for (const c of categories) {
      map.set(c.id, c.name);
    }
    return map;
  }, [categories]);

  const stats = useMemo(() => {
    const activeCount = products.filter((p) => p.status === 'ACTIVE').length;
    const outOfStockCount = products.filter((p) => getTotalStock(p) === 0).length;
    return {
      total: products.length,
      active: activeCount,
      outOfStock: outOfStockCount,
    };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && p.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.id.includes(q) ||
        p.variants.some((v) => v.sku.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'NAME_ASC') return a.name.localeCompare(b.name, 'vi');
      if (sortBy === 'NAME_DESC') return b.name.localeCompare(a.name, 'vi');
      if (sortBy === 'STOCK_ASC') return getTotalStock(a) - getTotalStock(b);
      if (sortBy === 'STOCK_DESC') return getTotalStock(b) - getTotalStock(a);
      return Number(b.id) - Number(a.id);
    });
  }, [categoryFilter, products, search, sortBy, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedProducts = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredProducts.slice(start, start + PAGE_SIZE);
  }, [filteredProducts, safePage]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, categoryFilter, sortBy]);

  const openProductDetail = (prod: Product) => {
    setSelectedProductId(prod.id);
    setDetailTab('general');
  };

  const handleCreateProduct = async () => {
    if (!newName.trim() || !newSlug.trim()) {
      showToast('error', 'Vui lòng nhập tên sản phẩm và slug.');
      return;
    }
    setCreating(true);
    try {
      const created = await fashionApi.createAdminProduct({
        categoryId: newCatId,
        name: newName.trim(),
        slug: newSlug.trim(),
        description: newDesc.trim(),
        status: newStatus,
      });
      setCreateOpen(false);
      setNewName('');
      setNewSlug('');
      setNewDesc('');
      showToast('success', `Đã tạo sản phẩm #${created.id}.`);
      await loadCatalog();
      setSelectedProductId(created.id);
      setDetailTab('general');
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setCreating(false);
    }
  };

  const handleToggleProductStatus = async (prod: Product) => {
    try {
      const nextStatus: CatalogStatus = prod.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await fashionApi.updateAdminProduct(prod.id, { status: nextStatus });
      showToast('success', `Đã cập nhật "${prod.name}" → ${nextStatus}.`);
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    }
  };

  const handleConfirmDeleteProduct = async () => {
    if (!deleteProductTarget) return;
    setDeletingProduct(true);
    try {
      await fashionApi.removeAdminProduct(deleteProductTarget.id);
      if (selectedProductId === deleteProductTarget.id) {
        setSelectedProductId(null);
      }
      showToast('success', `Đã xóa sản phẩm #${deleteProductTarget.id}.`);
      setDeleteProductTarget(null);
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setDeletingProduct(false);
    }
  };

  const handleSaveGeneral = async () => {
    if (!selectedProduct) return;
    setSavingGeneral(true);
    try {
      if (isAdmin) {
        await fashionApi.updateAdminProduct(selectedProduct.id, {
          name: editName.trim(),
          slug: editSlug.trim(),
          categoryId: editCatId,
          status: editStatus,
          description: editDesc,
        });
      } else {
        await fashionApi.updateAdminProduct(selectedProduct.id, {
          description: editDesc,
        });
      }
      showToast('success', 'Đã lưu thông tin sản phẩm.');
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setSavingGeneral(false);
    }
  };

  const handleCreateVariant = async () => {
    if (!selectedProduct) return;
    if (!varSku.trim() || !varSize.trim() || !varColor.trim() || !varPrice.trim()) {
      showToast('error', 'Vui lòng nhập đầy đủ SKU, size, màu và giá.');
      return;
    }
    setVarSaving(true);
    try {
      await fashionApi.createAdminVariant(selectedProduct.id, {
        sku: varSku.trim(),
        size: varSize.trim(),
        color: varColor.trim(),
        price: varPrice.trim(),
        status: 'ACTIVE',
      });
      setVarSku('');
      showToast('success', 'Đã thêm biến thể SKU (tồn ban đầu = 0).');
      await loadCatalog();
      await loadProductChildren(selectedProduct.id);
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setVarSaving(false);
    }
  };

  const handleConfirmDeleteVariant = async () => {
    if (!selectedProduct || !deleteVariantTarget) return;
    setDeletingVariant(true);
    try {
      await fashionApi.removeAdminVariant(selectedProduct.id, deleteVariantTarget.id);
      showToast('success', `Đã xóa SKU ${deleteVariantTarget.sku}.`);
      setDeleteVariantTarget(null);
      await loadCatalog();
      await loadProductChildren(selectedProduct.id);
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setDeletingVariant(false);
    }
  };

  const handleWebFileUpload = () => {
    if (!selectedProduct || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setImgSaving(true);
      try {
        await fashionApi.uploadAdminImage(selectedProduct.id, {
          blob: file,
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
        });
        showToast('success', 'Đã upload ảnh sản phẩm lên server.');
        await loadCatalog();
        await loadProductChildren(selectedProduct.id);
      } catch (err) {
        showToast('error', handleApiError(err));
      } finally {
        setImgSaving(false);
      }
    };
    input.click();
  };

  const handleAddImage = async () => {
    if (!selectedProduct || !imgKey.trim()) return;
    setImgSaving(true);
    try {
      await fashionApi.createAdminImage(selectedProduct.id, {
        storageKey: imgKey.trim(),
        altText: imgAlt.trim() || undefined,
        sortOrder: images.length,
      });
      setImgAlt('');
      showToast('success', 'Đã liên kết ảnh vào sản phẩm.');
      await loadCatalog();
      await loadProductChildren(selectedProduct.id);
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setImgSaving(false);
    }
  };

  const handlePickExtractSource = () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      setExtractSource({
        previewUri: URL.createObjectURL(file),
        uploadFile: {
          blob: file,
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
        },
      });
      setExtractedResult(null);
      setExtractError(null);
    };
    input.click();
  };

  const handleRunExtractGarment = async () => {
    setExtractError(null);
    if (!extractSource) {
      setExtractError('Hãy chọn ảnh trang phục hoặc ảnh người mẫu đang mặc trước.');
      return;
    }
    setExtractBusy(true);
    try {
      const out = await fashionApi.extractGarmentGhostMannequin(
        extractSource.uploadFile,
        extractMode,
        extractPrompt,
      );
      setExtractedResult(out);
      showToast('success', 'Đã tách trang phục Ghost Mannequin nền trắng sạch.');
    } catch (err) {
      setExtractError(handleApiError(err, 'Không tách được trang phục lúc này.'));
    } finally {
      setExtractBusy(false);
    }
  };

  const handleSaveExtractedAsProductImage = async () => {
    if (!selectedProduct || !extractedResult) return;
    setImgSaving(true);
    try {
      const binary = atob(extractedResult.imageBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: extractedResult.mimeType || 'image/png' });
      await fashionApi.uploadAdminImage(selectedProduct.id, {
        blob,
        fileName: `ghost-mannequin-${selectedProduct.id}-${Date.now()}.png`,
        mimeType: extractedResult.mimeType || 'image/png',
      });
      showToast('success', 'Đã lưu ảnh Ghost Mannequin vào sản phẩm.');
      await loadCatalog();
      await loadProductChildren(selectedProduct.id);
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setImgSaving(false);
    }
  };

  if (loading) {
    return <StateCard kind="loading" title="Đang tải danh sách sản phẩm..." />;
  }

  if (error) {
    return (
      <StateCard
        kind="error"
        title="Không thể truy cập Sản phẩm quản trị"
        message={error}
        actionLabel="Thử lại"
        onAction={() => void loadCatalog()}
      />
    );
  }

  const availableKeys = fashionApi.isMockMode() ? mockServer.listAvailableStorageKeys() : [];

  // ==================== CHẾ ĐỘ CHI TIẾT SẢN PHẨM (4 TAB) ====================
  if (selectedProduct) {
    const tabs: Array<{ key: DetailTab; label: string; icon: React.ComponentProps<typeof Feather>['name'] }> = [
      { key: 'general', label: 'Thông tin chung', icon: 'file-text' },
      { key: 'variants', label: `Biến thể SKU (${variants.length})`, icon: 'layers' },
      { key: 'images', label: `Ảnh sản phẩm (${images.length})`, icon: 'image' },
      { key: 'ghost', label: 'AI Ghost Mannequin', icon: 'scissors' },
    ];

    return (
      <View style={styles.stack}>
        <AdminPageHeader
          breadcrumb={`Quản lý sản phẩm / Sản phẩm / #${selectedProduct.id}`}
          title={selectedProduct.name}
          subtitle={`Slug: ${selectedProduct.slug} · Danh mục: ${
            categoryMap.get(selectedProduct.categoryId) ?? `#${selectedProduct.categoryId}`
          }`}
          actions={
            <View style={styles.rowWrap}>
              <StatusBadge
                label={selectedProduct.status}
                tone={selectedProduct.status === 'ACTIVE' ? 'success' : 'warning'}
              />
              {isAdmin ? (
                <EditorialButton
                  label={selectedProduct.status === 'ACTIVE' ? 'Ẩn sản phẩm' : 'Xuất bản'}
                  variant="secondary"
                  size="sm"
                  onPress={() => void handleToggleProductStatus(selectedProduct)}
                />
              ) : null}
              <EditorialButton
                label="Quay lại danh sách"
                variant="ghost"
                size="sm"
                icon={<Feather name="arrow-left" size={iconSize.xs} color={colors.ink} />}
                onPress={() => setSelectedProductId(null)}
              />
            </View>
          }
        />

        {/* 4 Tabs Navigation */}
        <View style={[styles.tabBar, shadows.soft]}>
          {tabs.map((t) => {
            const active = detailTab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setDetailTab(t.key)}
                style={[styles.tabBtn, active && styles.tabBtnActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Feather
                  name={t.icon}
                  size={iconSize.xs}
                  color={active ? colors.accent : colors.muted}
                />
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Tab 1: Thông tin chung */}
        {detailTab === 'general' ? (
          <View style={[styles.panel, shadows.card]}>
            <Text style={styles.panelTitle}>Thông tin chung</Text>
            {isAdmin ? (
              <>
                <View style={styles.formGrid}>
                  <View style={styles.formCol}>
                    <FieldInput label="Tên sản phẩm" value={editName} onChangeText={setEditName} />
                  </View>
                  <View style={styles.formCol}>
                    <FieldInput label="Slug (duy nhất)" value={editSlug} onChangeText={setEditSlug} />
                  </View>
                </View>

                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLabel}>Danh mục</Text>
                  <View style={styles.rowWrap}>
                    {categories.map((c) => (
                      <Pressable
                        key={c.id}
                        onPress={() => setEditCatId(c.id)}
                        style={[styles.chip, editCatId === c.id && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, editCatId === c.id && styles.chipTextActive]}>
                          {c.name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLabel}>Trạng thái hiển thị</Text>
                  <View style={styles.rowWrap}>
                    {(['ACTIVE', 'INACTIVE'] as const).map((st) => (
                      <Pressable
                        key={st}
                        onPress={() => setEditStatus(st)}
                        style={[styles.chip, editStatus === st && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, editStatus === st && styles.chipTextActive]}>
                          {st}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </>
            ) : (
              <Text style={styles.rbacNote}>
                Staff (catalog.content.edit) được chỉnh sửa mô tả và ảnh sản phẩm; tên, slug, danh mục và trạng thái thuộc quyền Admin.
              </Text>
            )}

            <FieldInput
              label="Mô tả sản phẩm"
              value={editDesc}
              onChangeText={setEditDesc}
              multiline
            />

            <View style={styles.actionsEnd}>
              <EditorialButton
                label="Lưu thông tin"
                size="sm"
                loading={savingGeneral}
                onPress={() => void handleSaveGeneral()}
              />
            </View>
          </View>
        ) : null}

        {/* Tab 2: Biến thể SKU */}
        {detailTab === 'variants' ? (
          <View style={[styles.panel, shadows.card]}>
            <Text style={styles.panelTitle}>Biến thể SKU</Text>
            {detailLoading ? (
              <StateCard kind="loading" title="Đang tải biến thể..." />
            ) : !isAdmin ? (
              <Text style={styles.rbacNote}>
                Quản lý giá và tạo/xóa SKU thuộc quyền Admin (Staff chỉ chỉnh mô tả và ảnh).
              </Text>
            ) : (
              <>
                {variants.length === 0 ? (
                  <StateCard kind="empty" title="Chưa có biến thể SKU nào" />
                ) : isTabletUp ? (
                  <View style={styles.table}>
                    <View style={styles.tableHeader}>
                      <Text style={[styles.th, { flex: 1.6 }]}>SKU</Text>
                      <Text style={[styles.th, { width: 70 }]}>Size</Text>
                      <Text style={[styles.th, { flex: 1 }]}>Màu</Text>
                      <Text style={[styles.th, { width: 110 }]}>Giá</Text>
                      <Text style={[styles.th, { width: 100 }]}>Tồn kho</Text>
                      <Text style={[styles.th, { width: 90 }]}>Trạng thái</Text>
                      <Text style={[styles.th, { width: 64, textAlign: 'right' }]}>Xử lý</Text>
                    </View>
                    {variants.map((v) => {
                      const outOfStock = v.stockQuantity === 0;
                      return (
                        <View
                          key={v.id}
                          style={[styles.tableRow, outOfStock && styles.tableRowOutOfStock]}
                        >
                          <Text style={[styles.cellMono, { flex: 1.6, color: colors.ink }]} numberOfLines={1}>
                            {v.sku}
                          </Text>
                          <Text style={[styles.cellPrimary, { width: 70 }]}>{v.size}</Text>
                          <Text style={[styles.cellMeta, { flex: 1 }]} numberOfLines={1}>
                            {v.color}
                          </Text>
                          <Text style={[styles.cellPrimary, { width: 110 }]}>{formatVnd(v.price)}</Text>
                          <View style={{ width: 100, alignItems: 'flex-start' }}>
                            <StatusBadge
                              label={outOfStock ? 'Hết hàng (0)' : `Còn ${v.stockQuantity}`}
                              tone={outOfStock ? 'danger' : 'success'}
                            />
                          </View>
                          <View style={{ width: 90, alignItems: 'flex-start' }}>
                            <StatusBadge
                              label={v.status}
                              tone={v.status === 'ACTIVE' ? 'success' : 'neutral'}
                            />
                          </View>
                          <View style={{ width: 64, alignItems: 'flex-end' }}>
                            <AdminActionMenu
                              accessibilityLabel={`Thao tác SKU ${v.sku}`}
                              actions={[
                                {
                                  key: 'toggle',
                                  label: v.status === 'ACTIVE' ? 'Tắt SKU' : 'Bật SKU',
                                  icon: v.status === 'ACTIVE' ? 'pause-circle' : 'play-circle',
                                  onPress: async () => {
                                    try {
                                      await fashionApi.updateAdminVariant(selectedProduct.id, v.id, {
                                        status: v.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                      });
                                      await loadProductChildren(selectedProduct.id);
                                      await loadCatalog();
                                    } catch (err) {
                                      showToast('error', handleApiError(err));
                                    }
                                  },
                                },
                                {
                                  key: 'delete',
                                  label: 'Xóa SKU',
                                  icon: 'trash-2',
                                  tone: 'danger',
                                  onPress: () => setDeleteVariantTarget(v),
                                },
                              ]}
                            />
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View style={styles.cardList}>
                    {variants.map((v) => {
                      const outOfStock = v.stockQuantity === 0;
                      return (
                        <View
                          key={v.id}
                          style={[styles.mobileCard, outOfStock && styles.tableRowOutOfStock]}
                        >
                          <View style={styles.mobileCardTop}>
                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <Text style={styles.cellMono}>{v.sku}</Text>
                              <Text style={styles.cellMeta}>
                                Size {v.size} · {v.color} · {formatVnd(v.price)}
                              </Text>
                            </View>
                            <StatusBadge
                              label={outOfStock ? 'Hết (0)' : `Tồn: ${v.stockQuantity}`}
                              tone={outOfStock ? 'danger' : 'success'}
                            />
                            <AdminActionMenu
                              actions={[
                                {
                                  key: 'toggle',
                                  label: v.status === 'ACTIVE' ? 'Tắt SKU' : 'Bật SKU',
                                  icon: v.status === 'ACTIVE' ? 'pause-circle' : 'play-circle',
                                  onPress: async () => {
                                    try {
                                      await fashionApi.updateAdminVariant(selectedProduct.id, v.id, {
                                        status: v.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                      });
                                      await loadProductChildren(selectedProduct.id);
                                      await loadCatalog();
                                    } catch (err) {
                                      showToast('error', handleApiError(err));
                                    }
                                  },
                                },
                                {
                                  key: 'delete',
                                  label: 'Xóa SKU',
                                  icon: 'trash-2',
                                  tone: 'danger',
                                  onPress: () => setDeleteVariantTarget(v),
                                },
                              ]}
                            />
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}

                <View style={styles.subBox}>
                  <Text style={styles.subTitle}>Thêm biến thể mới (tồn mặc định = 0)</Text>
                  <View style={styles.formGrid}>
                    <View style={styles.formCol}>
                      <FieldInput
                        label="SKU duy nhất"
                        value={varSku}
                        onChangeText={setVarSku}
                        placeholder="SOI-NEW-BLK-M"
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 90 }}>
                      <FieldInput label="Size" value={varSize} onChangeText={setVarSize} />
                    </View>
                    <View style={{ flex: 1, minWidth: 110 }}>
                      <FieldInput label="Màu" value={varColor} onChangeText={setVarColor} />
                    </View>
                    <View style={{ flex: 1, minWidth: 130 }}>
                      <FieldInput
                        label="Giá (Decimal)"
                        value={varPrice}
                        onChangeText={setVarPrice}
                        placeholder="450000.00"
                      />
                    </View>
                  </View>
                  <View style={styles.actionsEnd}>
                    <EditorialButton
                      label="Thêm biến thể"
                      size="sm"
                      loading={varSaving}
                      onPress={() => void handleCreateVariant()}
                    />
                  </View>
                </View>
              </>
            )}
          </View>
        ) : null}

        {/* Tab 3: Ảnh sản phẩm */}
        {detailTab === 'images' ? (
          <View style={[styles.panel, shadows.card]}>
            <View style={styles.rowBetween}>
              <Text style={styles.panelTitle}>Ảnh sản phẩm ({images.length})</Text>
              {Platform.OS === 'web' && !fashionApi.isMockMode() ? (
                <EditorialButton
                  label="Upload ảnh JPEG/PNG"
                  size="sm"
                  icon={<Feather name="upload" size={iconSize.xs} color={colors.accentInk} />}
                  loading={imgSaving}
                  onPress={handleWebFileUpload}
                />
              ) : null}
            </View>

            {detailLoading ? (
              <StateCard kind="loading" title="Đang tải ảnh sản phẩm..." />
            ) : images.length === 0 ? (
              <StateCard kind="empty" title="Sản phẩm chưa có ảnh" />
            ) : (
              <View style={styles.galleryGrid}>
                {images.map((img) => (
                  <View key={img.id} style={styles.imgCard}>
                    <GarmentArtwork uri={img.url} altText={img.altText} height={116} />
                    <Text style={styles.cellMeta} numberOfLines={2}>
                      {img.altText || `Ảnh #${img.id}`}
                    </Text>
                    <EditorialButton
                      label="Gỡ ảnh"
                      variant="ghost"
                      size="sm"
                      onPress={async () => {
                        try {
                          await fashionApi.removeAdminImage(selectedProduct.id, img.id);
                          showToast('success', 'Đã gỡ ảnh khỏi sản phẩm.');
                          await loadProductChildren(selectedProduct.id);
                          await loadCatalog();
                        } catch (err) {
                          showToast('error', handleApiError(err));
                        }
                      }}
                    />
                  </View>
                ))}
              </View>
            )}

            {/* Phần phụ: liên kết storageKey theo ADR-0004 */}
            <View style={styles.subBox}>
              <Pressable
                onPress={() => setShowStorageKeyForm((prev) => !prev)}
                style={styles.rowBetween}
                accessibilityRole="button"
              >
                <Text style={styles.subTitle}>Liên kết thủ công bằng storageKey (Phần phụ)</Text>
                <Feather
                  name={showStorageKeyForm ? 'chevron-up' : 'chevron-down'}
                  size={iconSize.sm}
                  color={colors.muted}
                />
              </Pressable>
              {showStorageKeyForm || fashionApi.isMockMode() ? (
                <View style={{ gap: spacing.sm }}>
                  {availableKeys.length > 0 ? (
                    <View style={styles.rowWrap}>
                      {availableKeys.map((key) => (
                        <Pressable
                          key={key}
                          onPress={() => setImgKey(key)}
                          style={[styles.chip, imgKey === key && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, imgKey === key && styles.chipTextActive]}>
                            {key}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                  <View style={styles.formGrid}>
                    <View style={styles.formCol}>
                      <FieldInput label="storageKey" value={imgKey} onChangeText={setImgKey} />
                    </View>
                    <View style={styles.formCol}>
                      <FieldInput
                        label="Mô tả ảnh (altText)"
                        value={imgAlt}
                        onChangeText={setImgAlt}
                        placeholder="Góc chụp chính diện"
                      />
                    </View>
                  </View>
                  <View style={styles.actionsEnd}>
                    <EditorialButton
                      label="Liên kết storageKey"
                      variant="secondary"
                      size="sm"
                      loading={imgSaving}
                      onPress={() => void handleAddImage()}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}

        {/* Tab 4: AI Ghost Mannequin */}
        {detailTab === 'ghost' ? (
          <View style={[styles.panel, shadows.card]}>
            <Text style={styles.panelTitle}>AI Ghost Mannequin Studio</Text>
            <Text style={styles.cellMeta}>
              Tải ảnh trang phục hoặc người mẫu đang mặc → AI tách sạch người thừa, đặt lên nền trắng #FFFFFF để lưu trực tiếp làm ảnh sản phẩm chuẩn Try-On.
            </Text>

            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Chế độ tách trang phục</Text>
              <View style={styles.rowWrap}>
                {(
                  [
                    { key: 'upper', label: 'Chỉ tách áo' },
                    { key: 'full', label: 'Tách cả bộ' },
                    { key: 'accessories', label: 'Giữ phụ kiện' },
                  ] as const
                ).map((m) => (
                  <Pressable
                    key={m.key}
                    onPress={() => setExtractMode(m.key)}
                    style={[styles.chip, extractMode === m.key && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, extractMode === m.key && styles.chipTextActive]}>
                      {m.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <FieldInput
              label="Prompt tách chi tiết (tùy chọn)"
              value={extractPrompt}
              onChangeText={setExtractPrompt}
              placeholder="Ví dụ: Chỉ tách áo dài lụa, giữ hoa văn sen, bỏ bàn tay..."
            />

            <View style={styles.rowWrap}>
              {Platform.OS === 'web' ? (
                <EditorialButton
                  label="Chọn ảnh mẫu để tách"
                  variant="secondary"
                  size="sm"
                  icon={<Feather name="image" size={iconSize.xs} color={colors.ink} />}
                  onPress={handlePickExtractSource}
                />
              ) : (
                <Text style={styles.cellMeta}>Chọn tệp ảnh đầu vào chỉ hỗ trợ trên Web.</Text>
              )}
              <EditorialButton
                label="Tách trang phục (AI)"
                size="sm"
                icon={<Feather name="scissors" size={iconSize.xs} color={colors.accentInk} />}
                loading={extractBusy}
                onPress={() => void handleRunExtractGarment()}
              />
            </View>

            {extractError ? <Text style={styles.errorText}>{extractError}</Text> : null}

            <View style={[styles.ghostCompareGrid, !isTabletUp && styles.ghostCompareStack]}>
              <View style={styles.ghostBox}>
                <Text style={styles.fieldLabel}>Ảnh đầu vào</Text>
                {extractSource ? (
                  <Image
                    source={{ uri: extractSource.previewUri }}
                    style={styles.ghostPreviewImg}
                    resizeMode="contain"
                  />
                ) : (
                  <View style={styles.ghostEmptyBox}>
                    <Text style={styles.cellMeta}>Chưa chọn ảnh mẫu</Text>
                  </View>
                )}
              </View>

              <View style={[styles.ghostBox, { backgroundColor: '#FFFFFF' }]}>
                <Text style={styles.fieldLabel}>Kết quả Ghost Mannequin (#FFFFFF)</Text>
                {extractedResult ? (
                  <>
                    <Image
                      source={{ uri: extractedResult.dataUri }}
                      style={styles.ghostPreviewImg}
                      resizeMode="contain"
                    />
                    <EditorialButton
                      label="Lưu làm ảnh sản phẩm"
                      size="sm"
                      loading={imgSaving}
                      onPress={() => void handleSaveExtractedAsProductImage()}
                    />
                  </>
                ) : (
                  <View style={styles.ghostEmptyBox}>
                    <Text style={styles.cellMeta}>Kết quả tách nền sẽ hiển thị tại đây</Text>
                  </View>
                )}
              </View>
            </View>
          </View>
        ) : null}

        <AdminConfirmModal
          visible={Boolean(deleteVariantTarget)}
          title="Xác nhận xóa biến thể SKU"
          message="Biến thể sẽ bị xóa khỏi sản phẩm. Nếu SKU đã phát sinh đơn hàng, máy chủ có thể từ chối xóa."
          targetLabel={
            deleteVariantTarget
              ? `${deleteVariantTarget.sku} · Size ${deleteVariantTarget.size} · ${deleteVariantTarget.color}`
              : undefined
          }
          confirmLabel="Xóa SKU"
          loading={deletingVariant}
          onCancel={() => setDeleteVariantTarget(null)}
          onConfirm={() => void handleConfirmDeleteVariant()}
        />
      </View>
    );
  }

  // ==================== CHẾ ĐỘ DANH SÁCH SẢN PHẨM ====================
  return (
    <View style={styles.stack}>
      <AdminPageHeader
        breadcrumb="Quản lý sản phẩm / Sản phẩm"
        title="Danh sách sản phẩm"
        subtitle="Quản lý sản phẩm, biến thể SKU, ảnh chuẩn Try-On và công cụ tách nền AI."
        actions={
          isAdmin ? (
            <EditorialButton
              label="Thêm sản phẩm"
              size="sm"
              icon={<Feather name="plus" size={iconSize.xs} color={colors.accentInk} />}
              onPress={() => setCreateOpen(true)}
            />
          ) : undefined
        }
      />

      <View style={styles.statsRow}>
        <AdminStatCard label="Tổng sản phẩm" value={stats.total} />
        <AdminStatCard label="Đang bán (Active)" value={stats.active} tone="accent" />
        <AdminStatCard label="Tổng tồn = 0" value={stats.outOfStock} tone="danger" />
      </View>

      <View style={[styles.panel, shadows.card]}>
        <View style={styles.toolbar}>
          <AdminSearchInput
            value={search}
            onChangeText={setSearch}
            placeholder="Tìm theo tên, slug hoặc SKU..."
          />
          <View style={styles.rowWrap}>
            {(
              [
                { key: 'ALL', label: 'Tất cả' },
                { key: 'ACTIVE', label: 'Active' },
                { key: 'INACTIVE', label: 'Inactive' },
              ] as const
            ).map((st) => (
              <Pressable
                key={st.key}
                onPress={() => setStatusFilter(st.key)}
                style={[styles.chip, statusFilter === st.key && styles.chipActive]}
              >
                <Text style={[styles.chipText, statusFilter === st.key && styles.chipTextActive]}>
                  {st.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.toolbar}>
          <View style={styles.rowWrap}>
            <Pressable
              onPress={() => setCategoryFilter('ALL')}
              style={[styles.chip, categoryFilter === 'ALL' && styles.chipActive]}
            >
              <Text style={[styles.chipText, categoryFilter === 'ALL' && styles.chipTextActive]}>
                Mọi danh mục
              </Text>
            </Pressable>
            {categories.map((c) => (
              <Pressable
                key={c.id}
                onPress={() => setCategoryFilter(c.id)}
                style={[styles.chip, categoryFilter === c.id && styles.chipActive]}
              >
                <Text style={[styles.chipText, categoryFilter === c.id && styles.chipTextActive]}>
                  {c.name}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.rowWrap}>
            {(
              [
                { key: 'NEWEST', label: 'Mới nhất' },
                { key: 'NAME_ASC', label: 'Tên A–Z' },
                { key: 'STOCK_ASC', label: 'Tồn tăng dần' },
                { key: 'STOCK_DESC', label: 'Tồn giảm dần' },
              ] as const
            ).map((s) => (
              <Pressable
                key={s.key}
                onPress={() => setSortBy(s.key)}
                style={[styles.chip, sortBy === s.key && styles.chipActive]}
              >
                <Text style={[styles.chipText, sortBy === s.key && styles.chipTextActive]}>
                  {s.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {pagedProducts.length === 0 ? (
          <StateCard
            kind="empty"
            title="Không tìm thấy sản phẩm phù hợp"
            message="Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc."
          />
        ) : isTable ? (
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.th, { width: 52 }]}>Ảnh</Text>
              <Text style={[styles.th, { flex: 2 }]}>Sản phẩm</Text>
              <Text style={[styles.th, { flex: 1.1 }]}>Danh mục</Text>
              <Text style={[styles.th, { width: 64 }]}>SKU</Text>
              <Text style={[styles.th, { width: 132 }]}>Khoảng giá</Text>
              <Text style={[styles.th, { width: 76 }]}>Tồn kho</Text>
              <Text style={[styles.th, { width: 88 }]}>Trạng thái</Text>
              <Text style={[styles.th, { width: 52, textAlign: 'right' }]} />
            </View>

            {pagedProducts.map((p) => {
              const totalStock = getTotalStock(p);
              const thumb = p.images[0];
              return (
                <View key={p.id} style={styles.tableRow}>
                  <Pressable onPress={() => openProductDetail(p)} style={styles.thumbBox}>
                    <GarmentArtwork
                      uri={thumb?.url}
                      altText={thumb?.altText ?? p.name}
                      height={48}
                    />
                  </Pressable>

                  <Pressable
                    onPress={() => openProductDetail(p)}
                    style={{ flex: 2, minWidth: 0, gap: 2 }}
                  >
                    <Text style={styles.cellPrimary} numberOfLines={1}>
                      {p.name}
                    </Text>
                    <Text style={styles.cellMono} numberOfLines={1}>
                      #{p.id} · {p.slug}
                    </Text>
                  </Pressable>

                  <Text style={[styles.cellMeta, { flex: 1.1 }]} numberOfLines={1}>
                    {categoryMap.get(p.categoryId) ?? `#${p.categoryId}`}
                  </Text>

                  <Text style={[styles.cellPrimary, { width: 64 }]}>{p.variants.length}</Text>

                  <Text style={[styles.cellMeta, { width: 132 }]} numberOfLines={1}>
                    {getPriceRangeLabel(p)}
                  </Text>

                  <View style={{ width: 76, alignItems: 'flex-start' }}>
                    <StatusBadge
                      label={String(totalStock)}
                      tone={totalStock === 0 ? 'danger' : 'success'}
                    />
                  </View>

                  <View style={{ width: 88, alignItems: 'flex-start' }}>
                    <StatusBadge
                      label={p.status}
                      tone={p.status === 'ACTIVE' ? 'success' : 'warning'}
                    />
                  </View>

                  <View style={{ width: 52, alignItems: 'flex-end' }}>
                    <AdminActionMenu
                      accessibilityLabel={`Thao tác sản phẩm ${p.name}`}
                      actions={[
                        {
                          key: 'view',
                          label: 'Xem / Chỉnh sửa',
                          icon: 'edit-2',
                          onPress: () => openProductDetail(p),
                        },
                        ...(isAdmin
                          ? [
                              {
                                key: 'toggle',
                                label: p.status === 'ACTIVE' ? 'Ẩn sản phẩm' : 'Xuất bản',
                                icon: (p.status === 'ACTIVE' ? 'eye-off' : 'eye') as React.ComponentProps<
                                  typeof Feather
                                >['name'],
                                onPress: () => void handleToggleProductStatus(p),
                              },
                              {
                                key: 'delete',
                                label: 'Xóa sản phẩm',
                                icon: 'trash-2' as React.ComponentProps<typeof Feather>['name'],
                                tone: 'danger' as const,
                                onPress: () => setDeleteProductTarget(p),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.cardList}>
            {pagedProducts.map((p) => {
              const totalStock = getTotalStock(p);
              const thumb = p.images[0];
              return (
                <View key={p.id} style={styles.mobileCard}>
                  <View style={styles.mobileCardTop}>
                    <Pressable onPress={() => openProductDetail(p)} style={styles.thumbBox}>
                      <GarmentArtwork
                        uri={thumb?.url}
                        altText={thumb?.altText ?? p.name}
                        height={52}
                      />
                    </Pressable>
                    <Pressable
                      onPress={() => openProductDetail(p)}
                      style={{ flex: 1, minWidth: 0, gap: 2 }}
                    >
                      <Text style={styles.cellPrimary} numberOfLines={1}>
                        {p.name}
                      </Text>
                      <Text style={styles.cellMono} numberOfLines={1}>
                        #{p.id} · {categoryMap.get(p.categoryId) ?? `#${p.categoryId}`}
                      </Text>
                      <Text style={styles.cellMeta} numberOfLines={1}>
                        {p.variants.length} SKU · {getPriceRangeLabel(p)}
                      </Text>
                    </Pressable>
                    <AdminActionMenu
                      accessibilityLabel={`Thao tác sản phẩm ${p.name}`}
                      actions={[
                        {
                          key: 'view',
                          label: 'Xem / Chỉnh sửa',
                          icon: 'edit-2',
                          onPress: () => openProductDetail(p),
                        },
                        ...(isAdmin
                          ? [
                              {
                                key: 'toggle',
                                label: p.status === 'ACTIVE' ? 'Ẩn sản phẩm' : 'Xuất bản',
                                icon: (p.status === 'ACTIVE' ? 'eye-off' : 'eye') as React.ComponentProps<
                                  typeof Feather
                                >['name'],
                                onPress: () => void handleToggleProductStatus(p),
                              },
                              {
                                key: 'delete',
                                label: 'Xóa sản phẩm',
                                icon: 'trash-2' as React.ComponentProps<typeof Feather>['name'],
                                tone: 'danger' as const,
                                onPress: () => setDeleteProductTarget(p),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </View>
                  <View style={styles.mobileCardBadges}>
                    <StatusBadge
                      label={p.status}
                      tone={p.status === 'ACTIVE' ? 'success' : 'warning'}
                    />
                    <StatusBadge
                      label={`Tồn: ${totalStock}`}
                      tone={totalStock === 0 ? 'danger' : 'success'}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Phân trang */}
        {filteredProducts.length > PAGE_SIZE ? (
          <View style={styles.paginationRow}>
            <Text style={styles.cellMeta}>
              Trang {safePage} / {totalPages} ({filteredProducts.length} sản phẩm)
            </Text>
            <View style={styles.rowWrap}>
              <EditorialButton
                label="Trước"
                variant="secondary"
                size="sm"
                disabled={safePage <= 1}
                onPress={() => setPage((prev) => Math.max(1, prev - 1))}
              />
              <EditorialButton
                label="Sau"
                variant="secondary"
                size="sm"
                disabled={safePage >= totalPages}
                onPress={() => setPage((prev) => Math.min(totalPages, prev + 1))}
              />
            </View>
          </View>
        ) : null}
      </View>

      {/* Modal tạo sản phẩm mới */}
      <Modal
        visible={createOpen}
        transparent
        animationType="fade"
        onRequestClose={() => (creating ? undefined : setCreateOpen(false))}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => (creating ? undefined : setCreateOpen(false))}
          />
          <View style={[styles.modalCard, shadows.lifted]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Thêm sản phẩm mới</Text>
              <Pressable
                onPress={() => (creating ? undefined : setCreateOpen(false))}
                style={styles.modalClose}
                accessibilityRole="button"
                accessibilityLabel="Đóng form thêm sản phẩm"
              >
                <Feather name="x" size={iconSize.sm} color={colors.muted} />
              </Pressable>
            </View>

            <FieldInput
              label="Tên sản phẩm"
              value={newName}
              onChangeText={setNewName}
              placeholder="Áo Sơ mi Poplin Trắng"
            />
            <FieldInput
              label="Slug (duy nhất)"
              value={newSlug}
              onChangeText={setNewSlug}
              placeholder="ao-so-mi-poplin-trang"
            />
            <FieldInput
              label="Mô tả"
              value={newDesc}
              onChangeText={setNewDesc}
              placeholder="Chất liệu thoáng mát..."
              multiline
            />

            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Danh mục</Text>
              <View style={styles.rowWrap}>
                {categories.map((c) => (
                  <Pressable
                    key={c.id}
                    onPress={() => setNewCatId(c.id)}
                    style={[styles.chip, newCatId === c.id && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, newCatId === c.id && styles.chipTextActive]}>
                      {c.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Trạng thái</Text>
              <View style={styles.rowWrap}>
                {(['ACTIVE', 'INACTIVE'] as const).map((st) => (
                  <Pressable
                    key={st}
                    onPress={() => setNewStatus(st)}
                    style={[styles.chip, newStatus === st && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, newStatus === st && styles.chipTextActive]}>
                      {st}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={styles.modalActions}>
              <EditorialButton
                label="Hủy"
                variant="secondary"
                size="sm"
                disabled={creating}
                onPress={() => setCreateOpen(false)}
              />
              <EditorialButton
                label="Tạo sản phẩm"
                size="sm"
                loading={creating}
                onPress={() => void handleCreateProduct()}
              />
            </View>
          </View>
        </View>
      </Modal>

      <AdminConfirmModal
        visible={Boolean(deleteProductTarget)}
        title="Xác nhận xóa sản phẩm"
        message="Sản phẩm sẽ bị xóa khỏi danh mục. Nếu sản phẩm đã có đơn hàng liên quan, máy chủ sẽ từ chối theo ràng buộc dữ liệu."
        targetLabel={
          deleteProductTarget
            ? `#${deleteProductTarget.id} · ${deleteProductTarget.name} (${deleteProductTarget.slug})`
            : undefined
        }
        confirmLabel="Xóa sản phẩm"
        loading={deletingProduct}
        onCancel={() => setDeleteProductTarget(null)}
        onConfirm={() => void handleConfirmDeleteProduct()}
      />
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
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  chipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  chipText: { fontFamily: typography.sans, fontSize: 12, fontWeight: '500', color: colors.ink },
  chipTextActive: { color: colors.accent, fontWeight: '700' },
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
  tableRowOutOfStock: {
    backgroundColor: colors.dangerSoft,
  },
  thumbBox: {
    width: 52,
    borderRadius: radius.xs,
    overflow: 'hidden',
  },
  cellPrimary: { fontFamily: typography.sans, fontSize: 13, fontWeight: '600', color: colors.ink },
  cellMeta: { fontFamily: typography.sans, fontSize: 12, color: colors.muted },
  cellMono: { fontFamily: typography.mono, fontSize: 11, color: colors.muted },
  cardList: { gap: spacing.sm },
  mobileCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
    gap: spacing.sm,
  },
  mobileCardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  mobileCardBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  paginationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  tabBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.xs,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
  },
  tabBtnActive: { backgroundColor: colors.accentSoft },
  tabText: { fontFamily: typography.sans, fontSize: 13, fontWeight: '600', color: colors.muted },
  tabTextActive: { color: colors.accent, fontWeight: '700' },
  formGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  formCol: { flex: 1, minWidth: 220 },
  fieldLabel: { fontFamily: typography.sans, fontSize: 13, fontWeight: '600', color: colors.ink },
  actionsEnd: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  rbacNote: {
    fontFamily: typography.sans,
    fontSize: 12,
    color: colors.muted,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  subBox: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  galleryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  imgCard: {
    width: 160,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.sm,
    gap: 6,
  },
  ghostCompareGrid: { flexDirection: 'row', gap: spacing.md },
  ghostCompareStack: { flexDirection: 'column' },
  ghostBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
    gap: spacing.sm,
    alignItems: 'center',
  },
  ghostPreviewImg: { width: '100%', height: 200, borderRadius: radius.xs },
  ghostEmptyBox: {
    width: '100%',
    height: 160,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: { fontFamily: typography.sans, fontSize: 12, color: colors.danger },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    width: '100%',
    maxWidth: 500,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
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
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});
