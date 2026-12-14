import React, { useCallback, useEffect, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DemoOfferEditor } from './DemoOfferEditor';
import { AdminProductControls, AdminProductPagination, AdminProductThumbnail } from './AdminProductControls';
import { SpinVideoImport } from '../../components/SpinVideoImport';
import { fashionApi } from '../../api/client';
import {
  EditorialButton,
  FieldInput,
  GarmentArtwork,
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
import { mockServer } from '../../mock/mockServer';
import { useApp } from '../../state/AppContext';
import { colors, radius, shadows, spacing, typography } from '../../theme/tokens';
import {
  AdminProductFilters,
  CatalogStatus,
  Category,
  EntityId,
  ExtractedGarmentResult,
  ExtractTargetMode,
  Product,
  ProductAudience,
  UploadFileInput,
} from '../../types/api';
import { formatVnd, getLowestActivePrice } from '../../utils/format';

/** Admin/Staff catalog panel managing Categories, Products, Variants, and storageKey Images (M1-10). */
export function AdminCatalogPanel({ initialQuery = "", onNavigatePanel }: { initialQuery?: string; onNavigatePanel?: () => void } = {}): React.ReactElement {
  const { user, handleApiError, showToast, navigate } = useApp();
  const { width } = useWindowDimensions();
  const [previewImageId, setPreviewImageId] = useState<EntityId>();
  const isAdmin = user?.role === 'ADMIN';
  const [section, setSection] = useState<'products' | 'categories' | 'detail'>('products');
  const [detailTab, setDetailTab] = useState<'info' | 'stock' | 'media'>('info');

  const [categories, setCategories] = useState<Category[]>([]);
  const [filters, setFilters] = useState<AdminProductFilters>(initialQuery ? { q: initialQuery } : {});
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 12;
  const [confirmDelete, setConfirmDelete] = useState<{ kind: 'product' | 'variant'; id: EntityId }>();
  const [variantEdit, setVariantEdit] = useState<{ id: EntityId; size: string; color: string; sku: string; price: string }>();
  const [stockEdit, setStockEdit] = useState<{ id: EntityId; direction: 'add' | 'subtract'; quantity: string; reason: string }>();
  const [stockSaving, setStockSaving] = useState(false);
  const [stockError, setStockError] = useState('');
  const [offerVariantId, setOfferVariantId] = useState<EntityId>();
  const [variantSaving, setVariantSaving] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<EntityId | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Category form state
  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catSaving, setCatSaving] = useState(false);

  // Product create/edit state
  const [prodName, setProdName] = useState('');
  const [prodSlug, setProdSlug] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodCatId, setProdCatId] = useState<EntityId>('');
  const [prodStatus, setProdStatus] = useState<CatalogStatus>('INACTIVE');
  const [prodSaving, setProdSaving] = useState(false);

  // Selected product inline description edit (available to Admin & Staff catalog.content.edit)
  const [editDesc, setEditDesc] = useState('');
  const [editMaterial, setEditMaterial] = useState('');
  const [editAudience, setEditAudience] = useState<ProductAudience | null>(null);
  const [editCare, setEditCare] = useState('');
  const [editSizeGuide, setEditSizeGuide] = useState('');
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<EntityId>('');
  const [editSaving, setEditSaving] = useState(false);
  const [imageEdit, setImageEdit] = useState<{ id: EntityId; altText: string; order: string }>();

  // Variant create state
  const [varSku, setVarSku] = useState('');
  const [varSize, setVarSize] = useState('M');
  const [varColor, setVarColor] = useState('Đen');
  const [varPrice, setVarPrice] = useState('450000.00');
  const [varSaving, setVarSaving] = useState(false);

  // Image storageKey link state
  const [imgKey, setImgKey] = useState('garments/linen-ivory.jpg');
  const [imgAlt, setImgAlt] = useState('');
  const [imgSaving, setImgSaving] = useState(false);

  // Admin Ghost Mannequin AI extractor state (Section 2)
  const [extractSource, setExtractSource] = useState<{
    previewUri: string;
    uploadFile: UploadFileInput;
  } | null>(null);
  const [extractMode, setExtractMode] = useState<ExtractTargetMode>('full');
  const [extractPrompt, setExtractPrompt] = useState('');
  const [extractBusy, setExtractBusy] = useState(false);
  const [extractedResult, setExtractedResult] = useState<ExtractedGarmentResult | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  /** Load categories and all products (including INACTIVE) for Admin catalog view. */
  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catList, prodPage] = await Promise.all([
        fashionApi.listAdminCategories(),
        fashionApi.listAdminProducts(page, pageSize, filters),
      ]);
      setCategories(catList);
      setTotal(prodPage.total);
      if (page > 1 && !prodPage.items.length) {
        setPage(Math.max(1, Math.ceil(prodPage.total / pageSize)));
        return;
      }
      setProducts(prodPage.items);
      if (catList[0]) {
        setProdCatId((prev) => catList.some((category) => category.id === prev) ? prev : (catList.find((category) => category.status === 'ACTIVE') ?? catList[0]).id);
      }
      setSelectedProductId((current) => prodPage.items.some(({ id }) => id === current) ? current : prodPage.items[0]?.id ?? null);
    } catch (err) {
      setError(handleApiError(err, 'Không thể tải Admin Catalog.'));
    } finally {
      setLoading(false);
    }
  }, [filters, handleApiError, page]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const selectedProduct = products.find((product) => product.id === selectedProductId);
  const images = selectedProduct?.images ?? [];
  const variants = selectedProduct?.variants ?? [];
  const previewImage = images.find(({ id }) => id === previewImageId) ?? images[0];
  useEffect(() => {
    setEditName(selectedProduct?.name ?? '');
    setEditCategory(selectedProduct?.categoryId ?? '');
    setEditDesc(selectedProduct?.description?.replace(/ Hình ảnh kết xuất 3D dành cho catalog demo\./g, ' Ảnh minh họa sản phẩm.') ?? '');
    setEditMaterial(selectedProduct?.material ?? '');
    setEditAudience(selectedProduct?.targetAudience ?? null);
    setEditCare(selectedProduct?.careInstructions ?? '');
    setEditSizeGuide(selectedProduct?.sizeGuide ?? '');
    setImageEdit(undefined);
    setVariantEdit(undefined);
    setStockEdit(undefined);
    setOfferVariantId(undefined);
    setStockError("");
    setConfirmDelete(undefined);
  }, [selectedProduct?.id, selectedProduct?.name, selectedProduct?.categoryId, selectedProduct?.description, selectedProduct?.material, selectedProduct?.targetAudience, selectedProduct?.careInstructions, selectedProduct?.sizeGuide]);

  /** Giải thích điều kiện hiển thị theo cùng quy tắc catalog công khai. */
  const hiddenReason = (product: Product): string | undefined => {
    if (product.status !== 'ACTIVE') return 'Chưa xuất bản';
    if (!categories.some((category) => category.id === product.categoryId && category.status === 'ACTIVE')) {
      return 'Danh mục đang ẩn';
    }
    if (!product.variants.some((variant) => variant.status === 'ACTIVE')) return 'Chưa có biến thể đang bật';
    return undefined;
  };

  /** Create a new category (Admin only). */
  const handleCreateCategory = async () => {
    setCatSaving(true);
    try {
      await fashionApi.createAdminCategory({
        name: catName,
        slug: catSlug,
        status: 'ACTIVE',
      });
      setCatName('');
      setCatSlug('');
      showToast('success', 'Đã tạo danh mục mới.');
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setCatSaving(false);
    }
  };

  /** Create a new product (Admin only). */
  const handleCreateProduct = async () => {
    setProdSaving(true);
    try {
      const created = await fashionApi.createAdminProduct({
        categoryId: prodCatId,
        name: prodName,
        slug: prodSlug,
        description: prodDesc,
        status: prodStatus,
      });
      setProdName('');
      setProdSlug('');
      setProdDesc('');
      setSelectedProductId(created.id);
      setSection("detail");
      onNavigatePanel?.();
      showToast('success', 'Đã lưu sản phẩm. Thêm biến thể và ảnh trước khi xuất bản.');
      if (page !== 1 || Object.values(filters).some(Boolean)) {
        setPage(1);
        setFilters({});
      } else {
        await loadCatalog();
      }
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setProdSaving(false);
    }
  };

  /** Lưu các thuộc tính SKU qua API chỉnh sửa hiện có. */
  const saveVariant = async () => {
    if (!variantEdit || !selectedProductId || variantSaving) return;
    const price = variantEdit.price.trim().replace(',', '.');
    if (!variantEdit.sku.trim() || !variantEdit.size.trim() || !variantEdit.color.trim() || !/^\d{1,10}(?:\.\d{1,2})?$/.test(price)) {
      showToast('error', 'Điền SKU, size, màu và giá hợp lệ.');
      return;
    }
    setVariantSaving(true);
    try {
      await fashionApi.updateAdminVariant(selectedProductId, variantEdit.id, {
        sku: variantEdit.sku.trim(), size: variantEdit.size.trim(), color: variantEdit.color.trim(),
        price: Number(price).toFixed(2),
      });
      setVariantEdit(undefined);
      showToast('success', 'Đã cập nhật SKU.');
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setVariantSaving(false);
    }
  };

  /** Ghi tăng hoặc giảm tồn của SKU qua dịch vụ kiểm kê hiện có và giữ lịch sử điều chỉnh. */
  const saveStock = async () => {
    if (!stockEdit || stockSaving) return;
    const quantity = Number(stockEdit.quantity);
    const reason = stockEdit.reason.trim();
    if (!/^\d+$/.test(stockEdit.quantity) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 2147483647 || !reason) {
      setStockError('Nhập số lượng nguyên dương và lý do điều chỉnh.');
      return;
    }
    setStockSaving(true);
    setStockError('');
    try {
      const movement = await fashionApi.adjustInventory(stockEdit.id, {
        delta: stockEdit.direction === 'add' ? quantity : -quantity,
        reason,
      });
      setProducts((current) => current.map((product) => ({
        ...product,
        variants: product.variants.map((variant) => variant.id === stockEdit.id
          ? { ...variant, stockQuantity: movement.stockQuantity } : variant),
      })));
      setStockEdit(undefined);
      showToast('success', 'Đã cập nhật tồn. SKU còn ' + movement.stockQuantity + ' món.');
    } catch (err) {
      setStockError(handleApiError(err, 'Không cập nhật được tồn kho.'));
    } finally {
      setStockSaving(false);
    }
  };

  /** Toggle product ACTIVE / INACTIVE status (Admin only). */
  const handleToggleProductStatus = async (prod: Product) => {
    try {
      if (prod.status !== 'ACTIVE') {
        if (!categories.some((category) => category.id === prod.categoryId && category.status === 'ACTIVE')) {
          showToast('error', 'Hãy bật danh mục trước khi xuất bản.');
          return;
        }
        if (!prod.variants.some((variant) => variant.status === 'ACTIVE')) {
          showToast('error', 'Hãy tạo hoặc bật ít nhất một biến thể trước khi xuất bản.');
          return;
        }
      }
      await fashionApi.updateAdminProduct(prod.id, {
        status: prod.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
      });
      showToast('success', `Đã cập nhật trạng thái ${prod.name}.`);
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    }
  };

  /** Save edited product description (Admin or Staff with catalog.content.edit). */
  const handleSaveDescription = async () => {
    if (!selectedProductId) return;
    setEditSaving(true);
    try {
      await fashionApi.updateAdminProduct(selectedProductId, {
        description: editDesc,
        ...(isAdmin ? {
          name: editName.trim(), categoryId: editCategory, material: editMaterial,
          careInstructions: editCare, sizeGuide: editSizeGuide, targetAudience: editAudience,
        } : {}),
      });
      showToast('success', 'Đã cập nhật thông tin sản phẩm.');
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setEditSaving(false);
    }
  };

  /** Create a new variant starting at stockQuantity = 0 (Admin only). */
  const handleCreateVariant = async () => {
    if (!selectedProductId) return;
    setVarSaving(true);
    try {
      await fashionApi.createAdminVariant(selectedProductId, {
        sku: varSku,
        size: varSize,
        color: varColor,
        price: varPrice,
        status: 'ACTIVE',
      });
      setVarSku('');
      showToast('success', 'Đã thêm biến thể (tồn ban đầu = 0).');
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setVarSaving(false);
    }
  };

  /** Link an existing local storageKey image to selected product (Admin or Staff catalog.content.edit). */
  const handleAddImage = async () => {
    if (!selectedProductId) return;
    setImgSaving(true);
    try {
      await fashionApi.createAdminImage(selectedProductId, {
        storageKey: imgKey,
        altText: imgAlt || undefined,
        sortOrder: images.length,
      });
      setImgAlt('');
      showToast('success', 'Đã liên kết ảnh vào sản phẩm.');
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setImgSaving(false);
    }
  };

  /** Pick and upload a real JPEG/PNG file from Web browser to OpenAPI v1.1.0 upload endpoint. */
  const handleWebFileUpload = () => {
    if (!selectedProductId || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setImgSaving(true);
      try {
        await fashionApi.uploadAdminImage(selectedProductId, {
          blob: file,
          fileName: file.name,
          mimeType: file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'),
        }, imgAlt);
        setImgAlt('');
        showToast('success', 'Đã lưu ảnh vào sản phẩm.');
        await loadCatalog();
      } catch (err) {
        showToast('error', handleApiError(err));
      } finally {
        setImgSaving(false);
      }
    };
    input.click();
  };

  /** Pick source photo (human wearing outfit or flat photo) for Ghost Mannequin extraction. */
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

  /** Run Colab AI Ghost Mannequin garment segmentation placing output on clean #FFFFFF backdrop. */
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

  /** Upload the extracted Ghost Mannequin PNG directly onto the selected catalog product. */
  const handleSaveExtractedAsProductImage = async () => {
    if (!selectedProductId || !extractedResult) return;
    setImgSaving(true);
    try {
      const binary = atob(extractedResult.imageBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: extractedResult.mimeType || 'image/png' });
      await fashionApi.uploadAdminImage(selectedProductId, {
        blob,
        fileName: `ghost-mannequin-${selectedProductId}-${Date.now()}.png`,
        mimeType: extractedResult.mimeType || 'image/png',
      }, imgAlt);
      setImgAlt('');
      showToast('success', 'Đã lưu ảnh Ghost Mannequin vào sản phẩm.');
      await loadCatalog();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setImgSaving(false);
    }
  };

  if (loading) {
    return <StateCard kind="loading" title="Đang tải danh mục quản trị..." />;
  }

  if (error) {
    return (
      <StateCard
        kind="error"
        title="Không thể mở danh sách sản phẩm quản trị"
        message={error}
        actionLabel="Thử lại"
        onAction={() => void loadCatalog()}
      />
    );
  }

  const availableKeys = fashionApi.isMockMode() ? mockServer.listAvailableStorageKeys() : [];

  return (
    <View style={styles.stack}>
      <View style={styles.rowWrap}>
        <EditorialButton label="Danh sách sản phẩm" compact variant={section === 'products' ? 'primary' : 'secondary'}
          onPress={() => { setSection('products'); onNavigatePanel?.(); }} />
        <EditorialButton label={'Danh mục (' + categories.length + ')'} compact variant={section === 'categories' ? 'primary' : 'secondary'}
          onPress={() => { setSection('categories'); onNavigatePanel?.(); }} />
      </View>
      {section === 'categories' ? <View style={[styles.panel, shadows.card]}>
        <Text style={styles.panelTitle}>Danh mục sản phẩm ({categories.length})</Text>
        <View style={styles.rowWrap}>
          {categories.map((c) => (
            <View key={c.id} style={styles.tagItem}>
              <Pressable accessibilityRole="button" accessibilityLabel={'Xem sản phẩm của ' + c.name}
                onPress={() => { setFilters({ categoryId: c.id }); setPage(1); setSection('products'); onNavigatePanel?.(); }}>
                <Text style={styles.boldText}>{c.name} ›</Text>
                <Text style={styles.tagText}>{c.slug}</Text>
              </Pressable>
              <StatusBadge label={c.status === 'ACTIVE' ? 'Đang hiển thị' : 'Đã ẩn'} tone={c.status === 'ACTIVE' ? 'success' : 'neutral'} />
              {isAdmin ? (
                <>
                  <EditorialButton
                    label={c.status === 'ACTIVE' ? 'Ẩn' : 'Bật'}
                    variant="ghost"
                    compact
                    onPress={async () => {
                      try {
                        await fashionApi.updateAdminCategory(c.id, {
                          status: c.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                        });
                        await loadCatalog();
                      } catch (err) {
                        showToast('error', handleApiError(err));
                      }
                    }}
                  />
                  <EditorialButton
                    label="Xóa"
                    variant="danger"
                    compact
                    onPress={async () => {
                      try {
                        await fashionApi.removeAdminCategory(c.id);
                        showToast('success', `Đã xóa danh mục #${c.id}.`);
                        await loadCatalog();
                      } catch (err) {
                        showToast('error', handleApiError(err));
                      }
                    }}
                  />
                </>
              ) : null}
            </View>
          ))}
        </View>

        {isAdmin ? (
          <View style={styles.inlineForm}>
            <Text style={styles.subTitle}>Tạo danh mục mới</Text>
            <View style={styles.formRow}>
              <View style={{ flex: 1, minWidth: 140 }}>
                <FieldInput
                  label="Tên danh mục"
                  value={catName}
                  onChangeText={setCatName}
                  placeholder="Áo kiểu Linen"
                />
              </View>
              <View style={{ flex: 1, minWidth: 140 }}>
                <FieldInput
                  label="Slug"
                  value={catSlug}
                  onChangeText={setCatSlug}
                  placeholder="ao-kieu-linen"
                />
              </View>
            </View>
            <EditorialButton
              label="Tạo danh mục"
              compact
              loading={catSaving}
              onPress={() => void handleCreateCategory()}
            />
          </View>
        ) : null}
      </View>

      : <>
      {section === 'products' ? <View style={[styles.panel, shadows.card]}>
        <Text style={styles.panelTitle}>{categories.find(({ id }) => id === filters.categoryId)?.name ?? 'Sản phẩm'}</Text>
        <AdminProductControls filters={filters} categories={categories}
          onChange={(next) => { setFilters(next); setPage(1); }} />
        <AdminProductPagination page={page} total={total} pageSize={pageSize} onChange={setPage} />
        {products.length === 0 ? <Text style={styles.mutedText}>Không có sản phẩm khớp bộ lọc.</Text> : null}
        <View style={styles.listStack}>
          {products.map((p) => {
            const selected = p.id === selectedProductId;
            return (
              <View
                key={p.id}
                style={[styles.productRow, selected && styles.productRowActive]}
              >
                <View style={styles.rowInner}>
                  <Pressable accessibilityRole="button" accessibilityLabel={'Sửa sản phẩm ' + p.name}
                    onPress={() => { setSelectedProductId(p.id); setPreviewImageId(undefined); setDetailTab('info'); setSection('detail'); onNavigatePanel?.(); }} style={{ flex: 1, minWidth: 216, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                    <AdminProductThumbnail name={p.name} url={p.images[0]?.url} />
                    <View style={{ flex: 1, gap: 3 }}>
                    <Text style={styles.boldText}>
                      #{p.id} · {p.name}
                    </Text>
                    <Text style={styles.mutedText}>
                      {categories.find(({ id }) => id === p.categoryId)?.name ?? 'Danh mục'} · {p.variants.length} SKU · {p.images.length} ảnh
                    </Text>
                    <Text style={styles.mutedText}>Tồn đang bán: {p.variants.filter(({ status }) => status === 'ACTIVE').reduce((sum, item) => sum + item.stockQuantity, 0)} món</Text>
                    </View>
                  </Pressable>
                  <StatusBadge
                    label={hiddenReason(p) ?? 'Đang hiện trên web'}
                    tone={hiddenReason(p) ? 'warning' : 'success'}
                  />
                  {isAdmin ? (
                    <>
                      <EditorialButton
                        label={p.status === 'ACTIVE' ? 'Ẩn' : 'Xuất bản'}
                        variant="secondary"
                        compact
                        onPress={() => void handleToggleProductStatus(p)}
                      />
                      {confirmDelete?.kind === 'product' && confirmDelete.id === p.id ? (
                        <EditorialButton label="Hủy xóa" compact variant="secondary" onPress={() => setConfirmDelete(undefined)} />
                      ) : null}
                      <EditorialButton
                        label={confirmDelete?.kind === 'product' && confirmDelete.id === p.id ? 'Xác nhận xóa sản phẩm' : 'Xóa'}
                        variant="danger"
                        compact
                        onPress={async () => {
                          if (confirmDelete?.kind !== 'product' || confirmDelete.id !== p.id) {
                            setConfirmDelete({ kind: 'product', id: p.id });
                            return;
                          }
                          setConfirmDelete(undefined);
                          try {
                            await fashionApi.removeAdminProduct(p.id);
                            if (selectedProductId === p.id) {
                              setSelectedProductId(null);
                            }
                            showToast('success', `Đã xóa sản phẩm #${p.id}.`);
                            await loadCatalog();
                          } catch (err) {
                            showToast('error', handleApiError(err));
                          }
                        }}
                      />
                    </>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>

        {isAdmin ? (
          <View style={styles.inlineForm}>
            <Text style={styles.subTitle}>Thêm sản phẩm mới</Text>
            <FieldInput
              label="Tên sản phẩm"
              value={prodName}
              onChangeText={setProdName}
              placeholder="Áo Sơ mi Poplin Trắng"
            />
            <FieldInput
              label="Slug (duy nhất)"
              value={prodSlug}
              onChangeText={setProdSlug}
              placeholder="ao-so-mi-poplin-trang"
            />
            <FieldInput
              label="Mô tả"
              value={prodDesc}
              onChangeText={setProdDesc}
              placeholder="Chất liệu thoáng mát..."
            />
            <View style={styles.rowWrap}>
              <Text style={styles.mutedText}>Danh mục:</Text>
              {categories.map((c) => (
                <Pressable
                  key={c.id}
                  onPress={() => setProdCatId(c.id)}
                  style={[styles.miniChip, prodCatId === c.id && styles.miniChipActive]}
                >
                  <Text style={styles.miniChipText}>{c.name}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.rowWrap}>
              {(['ACTIVE', 'INACTIVE'] as const).map((st) => (
                <Pressable
                  key={st}
                  onPress={() => setProdStatus(st)}
                  style={[styles.miniChip, prodStatus === st && styles.miniChipActive]}
                >
                  <Text style={styles.miniChipText}>{st === 'ACTIVE' ? 'Bật' : 'Bản nháp'}</Text>
                </Pressable>
              ))}
            </View>
            <EditorialButton
              label="Tạo sản phẩm"
              disabled={!prodCatId}
              compact
              loading={prodSaving}
              onPress={() => void handleCreateProduct()}
            />
          </View>
        ) : null}
      </View> : null}

      {/* Thông tin và các thao tác của sản phẩm đang mở. */}
      {section === 'detail' && selectedProduct ? (
        <View style={[styles.panel, styles.detailPanel, shadows.card]}>
          <View style={styles.detailTop}>
            <EditorialButton label="‹ Danh sách sản phẩm" variant="ghost" compact onPress={() => setSection('products')} />
            {!hiddenReason(selectedProduct) ? <EditorialButton label="Xem trên cửa hàng" variant="secondary" compact
              onPress={() => navigate({ name: 'product', productId: selectedProduct.id })} /> : null}
          </View>
          <View style={[styles.detailColumns, width >= 930 && styles.detailColumnsWide]}>
            <View style={[styles.detailGallery, width >= 930 && styles.detailGalleryWide]}>
              <View style={styles.detailPreview}>
                <GarmentArtwork uri={previewImage?.url} altText={selectedProduct.name} aspectRatio={1}
                  hideCaption frameless />
              </View>
              {images.length > 1 ? <View style={styles.rowWrap}>
                {images.slice(0, 4).map((image, index) => <Pressable key={image.id} accessibilityRole="button"
                  accessibilityLabel={`Ảnh sản phẩm ${index + 1}`}
                  accessibilityState={{ selected: previewImage?.id === image.id }}
                  style={[styles.detailThumbnail, previewImage?.id === image.id && { borderColor: colors.accent }]}
                  onPress={() => setPreviewImageId(image.id)}>
                  <AdminProductThumbnail name={image.altText || selectedProduct.name} url={image.url} size={54} />
                </Pressable>)}
              </View> : null}
            </View>
            <View style={styles.detailSummary}>
              <Text style={styles.mutedText}>{categories.find(({ id }) => id === selectedProduct.categoryId)?.name}</Text>
              <Text style={styles.detailTitle}>{selectedProduct.name}</Text>
              <View style={styles.rowWrap}>
                {variants.length ? <Text style={styles.detailPrice}>{formatVnd(getLowestActivePrice(selectedProduct))}</Text> : null}
                <StatusBadge label={hiddenReason(selectedProduct) ?? 'Đang hiển thị'} tone={hiddenReason(selectedProduct) ? 'warning' : 'success'} />
              </View>
              <Text style={styles.mutedText}>{variants.filter(({ status }) => status === 'ACTIVE').reduce((sum, variant) => sum + variant.stockQuantity, 0)} món có thể bán</Text>
              <View style={styles.rowWrap}>
                {([['info', 'Thông tin'], ['stock', 'Biến thể, tồn kho và mã giảm giá'], ['media', 'Ảnh sản phẩm']] as const).map(([tab, label]) => (
                  <EditorialButton key={tab} label={label} variant={tab === detailTab ? 'primary' : 'secondary'}
                    compact onPress={() => setDetailTab(tab)} />
                ))}
              </View>
              <View style={detailTab !== 'info' ? { display: 'none' } : styles.detailSection}>
          {isAdmin ? (
            <>
              <FieldInput label="Tên hiển thị" value={editName} onChangeText={setEditName} />
              <Text style={styles.mutedText}>Danh mục hiển thị</Text>
              <View style={styles.rowWrap}>
                {categories.map((category) => (
                  <Pressable key={category.id} onPress={() => setEditCategory(category.id)}
                    style={[styles.miniChip, editCategory === category.id && styles.miniChipActive]}>
                    <Text style={styles.miniChipText}>{category.name}{category.status !== 'ACTIVE' ? ' (ẩn)' : ''}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
          <FieldInput label="Mô tả sản phẩm" value={editDesc} onChangeText={setEditDesc} multiline />
          {isAdmin ? (
            <>
              <Text style={styles.mutedText}>Đối tượng mặc</Text>
              <View style={styles.rowWrap}>
                {([[null, 'Chưa phân loại'], ['MEN', 'Nam'], ['WOMEN', 'Nữ'], ['UNISEX', 'Cho cả nam và nữ']] as const).map(([value, label]) => (
                  <Pressable key={label} accessibilityRole="button" accessibilityLabel={label}
                    accessibilityState={{ selected: editAudience === value }}
                    onPress={() => setEditAudience(value)}
                    style={[styles.miniChip, editAudience === value && styles.miniChipActive]}>
                    <Text style={styles.miniChipText}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              <FieldInput label="Chất liệu"  value={editMaterial} onChangeText={setEditMaterial} maxLength={191} />
              <FieldInput label="Hướng dẫn bảo quản" value={editCare} onChangeText={setEditCare} multiline maxLength={1000} />
              <FieldInput label="Bảng số đo theo cỡ" value={editSizeGuide} onChangeText={setEditSizeGuide}
                placeholder="Mỗi dòng ghi một cỡ và số đo thực tế bằng cm" multiline maxLength={2000} />
            </>
          ) : null}
          <EditorialButton label="Lưu thông tin" variant="secondary" compact
            loading={editSaving} onPress={() => void handleSaveDescription()} />

              </View>
            </View>
          </View>
          <View style={detailTab !== 'stock' ? { display: 'none' } : styles.detailSection}>
          <View style={styles.divider} />
          <Text style={styles.subTitle}>Biến thể sản phẩm</Text>
          {!isAdmin ? (
            <Text style={styles.mutedText}>
              Quản trị viên có quyền chỉnh giá, tạo và xóa biến thể.
            </Text>
          ) : (
            <>
              {variants.length === 0 ? (
                <StateCard kind="empty" title="Chưa có biến thể nào" />
              ) : (
                variants.map((v) => (
                  <View key={v.id} style={styles.variantRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.boldText}>{v.sku}</Text>
                      <Text style={styles.mutedText}>
                        Cỡ {v.size} · {v.color} · {formatVnd(v.price)} · Tồn: {v.stockQuantity}
                      </Text>
                    </View>
                    <StatusBadge
                      label={v.status !== 'ACTIVE' ? 'Đang ẩn' : v.stockQuantity === 0 ? 'Hết hàng' : v.stockQuantity <= 5 ? 'Sắp hết' : 'Còn hàng'}
                      tone={v.status !== 'ACTIVE' ? 'neutral' : v.stockQuantity <= 5 ? 'warning' : 'success'}
                    />
                    <EditorialButton
                      label={v.status === 'ACTIVE' ? 'Tắt' : 'Bật'}
                      variant="ghost"
                      compact
                      onPress={async () => {
                        try {
                          await fashionApi.updateAdminVariant(selectedProduct.id, v.id, {
                            status: v.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                          });
                          await loadCatalog();
                        } catch (err) {
                          showToast('error', handleApiError(err));
                        }
                      }}
                    />
                    <EditorialButton label="Mã giảm giá" compact variant={offerVariantId === v.id ? 'primary' : 'secondary'}
                      onPress={() => setOfferVariantId((current) => current === v.id ? undefined : v.id)} />
                    <EditorialButton label="Chỉnh tồn" compact variant="secondary" disabled={stockSaving}
                      onPress={() => { setStockError(''); setStockEdit({ id: v.id, direction: 'add', quantity: '', reason: '' }); }} />
                    <EditorialButton label="Sửa biến thể" compact variant="secondary"
                      onPress={() => setVariantEdit({ id: v.id, sku: v.sku, size: v.size, color: v.color, price: v.price })} />
                    {confirmDelete?.kind === 'variant' && confirmDelete.id === v.id ? (
                      <EditorialButton label="Hủy xóa" compact variant="secondary" onPress={() => setConfirmDelete(undefined)} />
                    ) : null}
                    <EditorialButton
                      label={confirmDelete?.kind === 'variant' && confirmDelete.id === v.id ? 'Xác nhận xóa SKU' : 'Xóa'}
                      variant="danger"
                      compact
                      onPress={async () => {
                        if (confirmDelete?.kind !== 'variant' || confirmDelete.id !== v.id) {
                          setConfirmDelete({ kind: 'variant', id: v.id });
                          return;
                        }
                        setConfirmDelete(undefined);
                        try {
                          await fashionApi.removeAdminVariant(selectedProduct.id, v.id);
                          showToast('success', `Đã xóa SKU ${v.sku}.`);
                          await loadCatalog();
                        } catch (err) {
                          showToast('error', handleApiError(err));
                        }
                      }}
                    />
                  </View>
                ))
              )}

              {variants.filter(({ id }) => id === offerVariantId).map((variant) =>
                <DemoOfferEditor key={variant.sku} productId={selectedProduct.id} variant={variant} />)}
              {stockEdit ? <View style={styles.inlineForm}>
                <Text style={styles.subTitle}>Chỉnh tồn {variants.find((variant) => variant.id === stockEdit.id)?.sku}</Text>
                <View style={styles.rowWrap}>
                  <EditorialButton label="Tăng tồn" compact disabled={stockSaving} variant={stockEdit.direction === 'add' ? 'primary' : 'secondary'}
                    onPress={() => setStockEdit({ ...stockEdit, direction: 'add' })} />
                  <EditorialButton label="Giảm tồn" compact disabled={stockSaving} variant={stockEdit.direction === 'subtract' ? 'primary' : 'secondary'}
                    onPress={() => setStockEdit({ ...stockEdit, direction: 'subtract' })} />
                </View>
                <FieldInput label="Số lượng điều chỉnh" value={stockEdit.quantity} keyboardType="number-pad" maxLength={10}
                  onChangeText={(quantity) => setStockEdit({ ...stockEdit, quantity })} />
                <FieldInput label="Lý do điều chỉnh" value={stockEdit.reason} maxLength={255}
                  onChangeText={(reason) => setStockEdit({ ...stockEdit, reason })} />
                {stockError ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{stockError}</Text> : null}
                <View style={styles.rowWrap}>
                  <EditorialButton label="Lưu điều chỉnh tồn" compact loading={stockSaving} onPress={() => void saveStock()} />
                  <EditorialButton label="Hủy điều chỉnh" compact variant="secondary" disabled={stockSaving}
                    onPress={() => setStockEdit(undefined)} />
                </View>
              </View> : null}

              {variantEdit ? <View style={styles.inlineForm}>
                <Text style={styles.subTitle}>Chỉnh sửa biến thể</Text>
                {([['sku', 'SKU'], ['size', 'Cỡ'], ['color', 'Màu'], ['price', 'Giá VND']] as const).map(([field, label]) =>
                  <FieldInput key={field} label={label} value={variantEdit[field]}
                    onChangeText={(value) => setVariantEdit({ ...variantEdit, [field]: value })} />)}
                <View style={styles.rowWrap}>
                  <EditorialButton label="Lưu biến thể" compact loading={variantSaving} onPress={() => void saveVariant()} />
                  <EditorialButton label="Hủy chỉnh sửa" compact variant="secondary" disabled={variantSaving}
                    onPress={() => setVariantEdit(undefined)} />
                </View>
              </View> : null}

              <View style={styles.inlineForm}>
                <Text style={styles.subTitle}>Thêm biến thể mới (Tồn mặc định = 0)</Text>
                <FieldInput
                  label="SKU duy nhất"
                  value={varSku}
                  onChangeText={setVarSku}
                  placeholder="SOI-NEW-BLK-M"
                />
                <View style={styles.formRow}>
                  <View style={{ flex: 1, minWidth: 100 }}>
                    <FieldInput label="Cỡ" value={varSize} onChangeText={setVarSize} />
                  </View>
                  <View style={{ flex: 1, minWidth: 110 }}>
                    <FieldInput label="Màu" value={varColor} onChangeText={setVarColor} />
                  </View>
                  <View style={{ flex: 1, minWidth: 130 }}>
                    <FieldInput
                      label="Giá Decimal"
                      value={varPrice}
                      onChangeText={setVarPrice}
                      placeholder="450000.00"
                    />
                  </View>
                </View>
                <EditorialButton
                  label="Thêm biến thể"
                  compact
                  loading={varSaving}
                  onPress={() => void handleCreateVariant()}
                />
              </View>
            </>
          )}

          <View style={styles.divider} />
          </View>
          <View style={detailTab !== 'media' ? { display: 'none' } : styles.detailSection}>
          <Text style={styles.subTitle}>Ảnh sản phẩm</Text>
          <View style={styles.rowWrap}>
            {images.map((img) => (
              <View key={img.id} style={styles.imgCard}>
                <GarmentArtwork uri={img.url} altText={img.altText} height={90} />
                <Text style={styles.mutedText} numberOfLines={1}>
                  {img.altText}
                </Text>
                <EditorialButton label="Sửa ảnh" variant="secondary" compact
                  onPress={() => setImageEdit({ id: img.id, altText: img.altText, order: String(img.sortOrder) })} />
                <EditorialButton
                  label="Gỡ ảnh"
                  variant="ghost"
                  compact
                  onPress={async () => {
                    try {
                      await fashionApi.removeAdminImage(selectedProduct.id, img.id);
                      await loadCatalog();
                    } catch (err) {
                      showToast('error', handleApiError(err));
                    }
                  }}
                />
              </View>
            ))}
          </View>

          {imageEdit ? (
            <View style={styles.inlineForm}>
              <FieldInput label="Mô tả ảnh đã lưu" value={imageEdit.altText}
                onChangeText={(altText) => setImageEdit({ ...imageEdit, altText })} />
              <FieldInput label="Thứ tự ảnh" value={imageEdit.order} keyboardType="number-pad"
                onChangeText={(order) => setImageEdit({ ...imageEdit, order })} />
              <Text style={styles.mutedText}>Ảnh có số nhỏ nhất hiện trước. Nếu trùng số, ảnh tải trước hiện trước.</Text>
              <EditorialButton label="Lưu mô tả và thứ tự ảnh" compact loading={imgSaving}
                disabled={!/^\d{1,10}$/.test(imageEdit.order) || Number(imageEdit.order) > 2_147_483_647}
                onPress={async () => {
                  setImgSaving(true);
                  try {
                    await fashionApi.updateAdminImage(selectedProduct.id, imageEdit.id, {
                      altText: imageEdit.altText.trim(), sortOrder: Number(imageEdit.order),
                    });
                    setImageEdit(undefined);
                    await loadCatalog();
                    showToast('success', 'Đã cập nhật ảnh.');
                  } catch (err) {
                    showToast('error', handleApiError(err));
                  } finally {
                    setImgSaving(false);
                  }
                }} />
            </View>
          ) : null}
          <View style={styles.inlineForm}>
            <FieldInput label="Mô tả ảnh mới" value={imgAlt} onChangeText={setImgAlt}
              placeholder="Chính diện | Đen" maxLength={255} />
            <Text style={styles.mutedText}>
              Đặt mô tả theo mẫu Mặt trước | Đen, Mặt sau | Đen, Góc trái | Đen. Để bật xem 360°, chụp một vòng và đặt nhãn 0° | Đen, 30° | Đen, …, 330° | Đen. Gồm ảnh chính diện 0° và mặt sau 180°.
            </Text>
            {fashionApi.isMockMode() ? (
              <>
                <View style={styles.rowWrap}>
                  {availableKeys.map((key) => (
                    <Pressable key={key} onPress={() => setImgKey(key)}
                      style={[styles.miniChip, imgKey === key && styles.miniChipActive]}>
                      <Text style={styles.miniChipText}>{key}</Text>
                    </Pressable>
                  ))}
                </View>
                <FieldInput label="storageKey mẫu" value={imgKey} onChangeText={setImgKey} />
                <EditorialButton label="Liên kết ảnh mẫu" compact loading={imgSaving}
                  onPress={() => void handleAddImage()} />
              </>
            ) : Platform.OS === 'web' ? (
              <EditorialButton label="Tải ảnh JPG/PNG" variant="secondary" compact loading={imgSaving}
                onPress={handleWebFileUpload} />
            ) : null}
          </View>

          <View style={styles.divider} />
          {Platform.OS === 'web' && !fashionApi.isMockMode() ? (
            <SpinVideoImport key={selectedProduct.id} product={selectedProduct} onUpdated={async () => {
              const savedImages = await fashionApi.listAdminImages(selectedProduct.id);
              setProducts((current) => current.map((item) => item.id === selectedProduct.id
                ? { ...item, images: savedImages }
                : item));
            }} />
          ) : null}
          {/* Ghost Mannequin Garment Extraction Studio (Part 2) */}
          <View style={styles.inlineForm}>
            <Text style={styles.subTitle}>Tách trang phục khỏi ảnh</Text>
            <Text style={styles.mutedText}>
              Tải ảnh trang phục hoặc người mẫu đang mặc → AI tách sạch người thừa, đặt lên nền
              trắng #FFFFFF để lưu trực tiếp làm ảnh sản phẩm chuẩn Try-On.
            </Text>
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
                  style={[styles.miniChip, extractMode === m.key && styles.miniChipActive]}
                >
                  <Text style={styles.miniChipText}>{m.label}</Text>
                </Pressable>
              ))}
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
                  compact
                  onPress={handlePickExtractSource}
                />
              ) : null}
              <EditorialButton
                label="Tách trang phục (AI)"
                compact
                loading={extractBusy}
                onPress={() => void handleRunExtractGarment()}
              />
            </View>
            {extractError ? <Text style={styles.extractErr}>{extractError}</Text> : null}
            <View style={styles.extractPreviewRow}>
              {extractSource ? (
                <View style={styles.imgCard}>
                  <Text style={styles.mutedText}>Ảnh gốc tải lên</Text>
                  <Image
                    source={{ uri: extractSource.previewUri }}
                    style={{ width: '100%', height: 120, borderRadius: radius.xs }}
                    resizeMode="contain"
                  />
                </View>
              ) : null}
              {extractedResult ? (
                <View style={[styles.imgCard, { backgroundColor: '#FFFFFF' }]}>
                  <Text style={styles.mutedText}>Ảnh tách nền</Text>
                  <Image
                    source={{ uri: extractedResult.dataUri }}
                    style={{ width: '100%', height: 120, borderRadius: radius.xs }}
                    resizeMode="contain"
                  />
                  <EditorialButton
                    label="Lưu làm ảnh sản phẩm"
                    compact
                    loading={imgSaving}
                    onPress={() => void handleSaveExtractedAsProductImage()}
                  />
                </View>
              ) : null}
            </View>
          </View>
          </View>
        </View>
      ) : null}
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  panel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  detailPanel: { width: '100%', maxWidth: 1280, alignSelf: 'center' },
  detailTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  detailColumns: { gap: spacing.lg },
  detailColumnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  detailGallery: { gap: spacing.sm, width: '100%' },
  detailGalleryWide: { width: '37%', maxWidth: 440 },
  detailPreview: { overflow: 'hidden', borderRadius: radius.md, backgroundColor: colors.surfaceAlt },
  detailThumbnail: { borderRadius: radius.sm, borderColor: 'transparent', borderWidth: 2 },
  detailSummary: { flex: 1, minWidth: 0, gap: spacing.sm },
  detailPrice: { fontSize: 22, fontWeight: '800', color: colors.ink },
  detailTitle: { fontSize: 22, color: colors.ink, fontWeight: '800' },
  detailSection: { gap: spacing.sm },
  panelTitle: { fontFamily: typography.serif, fontSize: 19, color: colors.ink },
  subTitle: { fontFamily: typography.sans, fontSize: 14, fontWeight: '700', color: colors.ink },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  tagItem: {
    maxWidth: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  tagText: { flexShrink: 1, fontFamily: typography.sans, fontSize: 12, color: colors.ink },
  inlineForm: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  formRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  listStack: { gap: spacing.sm },
  productRow: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
  },
  productRowActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  rowInner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  boldText: { fontFamily: typography.sans, fontSize: 14, fontWeight: '600', color: colors.ink },
  mutedText: { fontFamily: typography.sans, fontSize: 12, color: colors.muted },
  miniChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  miniChipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  miniChipText: { fontFamily: typography.sans, fontSize: 12, color: colors.ink },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.xs },
  variantRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
  },
  imgCard: {
    width: 148,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.sm,
    gap: 4,
  },
  extractPreviewRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  extractErr: { fontFamily: typography.sans, fontSize: 12, color: colors.danger },
});
