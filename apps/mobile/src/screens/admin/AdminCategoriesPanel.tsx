import { Feather } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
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
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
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
import { CatalogStatus, Category } from '../../types/api';

type CategorySort = 'NAME_ASC' | 'NAME_DESC' | 'STATUS';
type StatusFilter = 'ALL' | CatalogStatus;

/** Tạo slug gợi ý từ tên tiếng Việt khi người dùng chưa nhập slug thủ công. */
function toSlugPreview(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Màn hình quản trị Danh mục độc lập: tìm kiếm, lọc trạng thái, sắp xếp, tạo/sửa và xóa có xác nhận. */
export function AdminCategoriesPanel(): React.ReactElement {
  const { user, handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isAdmin = user?.role === 'ADMIN';
  const isTable = width >= breakpoints.tablet;

  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sortBy, setSortBy] = useState<CategorySort>('NAME_ASC');

  // Form modal (tạo mới hoặc chỉnh sửa danh mục)
  const [formOpen, setFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [formName, setFormName] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [formStatus, setFormStatus] = useState<CatalogStatus>('ACTIVE');
  const [saving, setSaving] = useState(false);

  // Hộp thoại xác nhận xóa
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fashionApi.listAdminCategories();
      setCategories(list);
    } catch (err) {
      setError(handleApiError(err, 'Không thể tải danh sách danh mục.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  const stats = useMemo(() => {
    const activeCount = categories.filter((c) => c.status === 'ACTIVE').length;
    return {
      total: categories.length,
      active: activeCount,
      inactive: categories.length - activeCount,
    };
  }, [categories]);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = categories.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        c.id.includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'NAME_ASC') return a.name.localeCompare(b.name, 'vi');
      if (sortBy === 'NAME_DESC') return b.name.localeCompare(a.name, 'vi');
      if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
      return a.name.localeCompare(b.name, 'vi');
    });
  }, [categories, search, sortBy, statusFilter]);

  const openCreateModal = () => {
    setEditingCategory(null);
    setFormName('');
    setFormSlug('');
    setSlugTouched(false);
    setFormStatus('ACTIVE');
    setFormOpen(true);
  };

  const openEditModal = (cat: Category) => {
    setEditingCategory(cat);
    setFormName(cat.name);
    setFormSlug(cat.slug);
    setSlugTouched(true);
    setFormStatus(cat.status);
    setFormOpen(true);
  };

  const handleSaveCategory = async () => {
    const name = formName.trim();
    const slug = (formSlug.trim() || toSlugPreview(name)).trim();
    if (!name || !slug) {
      showToast('error', 'Vui lòng nhập tên danh mục và slug hợp lệ.');
      return;
    }
    setSaving(true);
    try {
      if (editingCategory) {
        await fashionApi.updateAdminCategory(editingCategory.id, {
          name,
          slug,
          status: formStatus,
        });
        showToast('success', `Đã cập nhật danh mục "${name}".`);
      } else {
        await fashionApi.createAdminCategory({
          name,
          slug,
          status: formStatus,
        });
        showToast('success', `Đã tạo danh mục "${name}".`);
      }
      setFormOpen(false);
      await loadCategories();
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (cat: Category) => {
    try {
      const nextStatus: CatalogStatus = cat.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await fashionApi.updateAdminCategory(cat.id, { status: nextStatus });
      showToast('success', `Danh mục "${cat.name}" → ${nextStatus}.`);
      await loadCategories();
    } catch (err) {
      showToast('error', handleApiError(err));
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await fashionApi.removeAdminCategory(deleteTarget.id);
      showToast('success', `Đã xóa danh mục #${deleteTarget.id} (${deleteTarget.name}).`);
      setDeleteTarget(null);
      await loadCategories();
    } catch (err) {
      // Giữ nguyên thông báo lỗi ràng buộc từ backend (ví dụ danh mục đang có sản phẩm)
      showToast('error', handleApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <StateCard kind="loading" title="Đang tải danh sách danh mục..." />;
  }

  if (error) {
    return (
      <StateCard
        kind="error"
        title="Không thể truy cập Danh mục"
        message={error}
        actionLabel="Thử lại"
        onAction={() => void loadCategories()}
      />
    );
  }

  return (
    <View style={styles.stack}>
      <AdminPageHeader
        breadcrumb="Quản lý sản phẩm / Danh mục"
        title="Danh mục sản phẩm"
        subtitle="Tổ chức nhóm hàng hóa hiển thị trên cửa hàng. Xóa danh mục đang chứa sản phẩm sẽ bị máy chủ từ chối."
        actions={
          isAdmin ? (
            <EditorialButton
              label="Thêm danh mục"
              size="sm"
              icon={<Feather name="plus" size={iconSize.xs} color={colors.accentInk} />}
              onPress={openCreateModal}
            />
          ) : undefined
        }
      />

      <View style={styles.statsRow}>
        <AdminStatCard label="Tổng danh mục" value={stats.total} />
        <AdminStatCard label="Đang hoạt động" value={stats.active} tone="accent" />
        <AdminStatCard label="Đang ẩn" value={stats.inactive} tone="warning" />
      </View>

      <View style={[styles.panel, shadows.card]}>
        <View style={styles.toolbar}>
          <AdminSearchInput
            value={search}
            onChangeText={setSearch}
            placeholder="Tìm theo tên hoặc slug danh mục..."
          />
          <View style={styles.chipGroup}>
            {(
              [
                { key: 'ALL', label: 'Tất cả' },
                { key: 'ACTIVE', label: 'Active' },
                { key: 'INACTIVE', label: 'Inactive' },
              ] as const
            ).map((f) => (
              <Pressable
                key={f.key}
                onPress={() => setStatusFilter(f.key)}
                style={[styles.chip, statusFilter === f.key && styles.chipActive]}
              >
                <Text style={[styles.chipText, statusFilter === f.key && styles.chipTextActive]}>
                  {f.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.chipGroup}>
            {(
              [
                { key: 'NAME_ASC', label: 'Tên A–Z' },
                { key: 'NAME_DESC', label: 'Tên Z–A' },
                { key: 'STATUS', label: 'Trạng thái' },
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

        {!isAdmin ? (
          <Text style={styles.rbacNote}>
            Tài khoản Staff chỉ xem danh mục; thao tác thêm/sửa/xóa danh mục thuộc quyền Admin.
          </Text>
        ) : null}

        {filteredCategories.length === 0 ? (
          <StateCard
            kind="empty"
            title="Không có danh mục phù hợp"
            message={
              search || statusFilter !== 'ALL'
                ? 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái.'
                : 'Chưa có danh mục nào trong hệ thống.'
            }
          />
        ) : isTable ? (
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.th, { flex: 2 }]}>Tên danh mục</Text>
              <Text style={[styles.th, { flex: 2 }]}>Slug</Text>
              <Text style={[styles.th, { width: 120 }]}>Trạng thái</Text>
              <Text style={[styles.th, { width: 96, textAlign: 'right' }]}>Hành động</Text>
            </View>
            {filteredCategories.map((c) => (
              <View key={c.id} style={styles.tableRow}>
                <View style={{ flex: 2, minWidth: 0 }}>
                  <Text style={styles.cellPrimary} numberOfLines={1}>
                    {c.name}
                  </Text>
                  <Text style={styles.cellMeta}>ID #{c.id}</Text>
                </View>
                <Text style={[styles.cellMono, { flex: 2 }]} numberOfLines={1}>
                  {c.slug}
                </Text>
                <View style={{ width: 120, alignItems: 'flex-start' }}>
                  <StatusBadge
                    label={c.status}
                    tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}
                  />
                </View>
                <View style={{ width: 96, alignItems: 'flex-end' }}>
                  {isAdmin ? (
                    <AdminActionMenu
                      accessibilityLabel={`Thao tác danh mục ${c.name}`}
                      actions={[
                        {
                          key: 'edit',
                          label: 'Chỉnh sửa',
                          icon: 'edit-2',
                          onPress: () => openEditModal(c),
                        },
                        {
                          key: 'toggle',
                          label: c.status === 'ACTIVE' ? 'Ẩn danh mục' : 'Kích hoạt',
                          icon: c.status === 'ACTIVE' ? 'eye-off' : 'eye',
                          onPress: () => void handleToggleStatus(c),
                        },
                        {
                          key: 'delete',
                          label: 'Xóa danh mục',
                          icon: 'trash-2',
                          tone: 'danger',
                          onPress: () => setDeleteTarget(c),
                        },
                      ]}
                    />
                  ) : (
                    <Text style={styles.cellMeta}>Chỉ xem</Text>
                  )}
                </View>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.cardList}>
            {filteredCategories.map((c) => (
              <View key={c.id} style={styles.mobileCard}>
                <View style={styles.mobileCardTop}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={styles.cellPrimary} numberOfLines={1}>
                      {c.name}
                    </Text>
                    <Text style={styles.cellMono} numberOfLines={1}>
                      #{c.id} · {c.slug}
                    </Text>
                  </View>
                  <StatusBadge
                    label={c.status}
                    tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}
                  />
                  {isAdmin ? (
                    <AdminActionMenu
                      accessibilityLabel={`Thao tác danh mục ${c.name}`}
                      actions={[
                        {
                          key: 'edit',
                          label: 'Chỉnh sửa',
                          icon: 'edit-2',
                          onPress: () => openEditModal(c),
                        },
                        {
                          key: 'toggle',
                          label: c.status === 'ACTIVE' ? 'Ẩn danh mục' : 'Kích hoạt',
                          icon: c.status === 'ACTIVE' ? 'eye-off' : 'eye',
                          onPress: () => void handleToggleStatus(c),
                        },
                        {
                          key: 'delete',
                          label: 'Xóa danh mục',
                          icon: 'trash-2',
                          tone: 'danger',
                          onPress: () => setDeleteTarget(c),
                        },
                      ]}
                    />
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Modal tạo / sửa danh mục */}
      <Modal
        visible={formOpen}
        transparent
        animationType="fade"
        onRequestClose={() => (saving ? undefined : setFormOpen(false))}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => (saving ? undefined : setFormOpen(false))}
          />
          <View style={[styles.modalCard, shadows.lifted]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingCategory ? `Sửa danh mục #${editingCategory.id}` : 'Tạo danh mục mới'}
              </Text>
              <Pressable
                onPress={() => (saving ? undefined : setFormOpen(false))}
                style={styles.modalClose}
                accessibilityRole="button"
                accessibilityLabel="Đóng form danh mục"
              >
                <Feather name="x" size={iconSize.sm} color={colors.muted} />
              </Pressable>
            </View>

            <FieldInput
              label="Tên danh mục"
              value={formName}
              onChangeText={(text) => {
                setFormName(text);
                if (!slugTouched && !editingCategory) {
                  setFormSlug(toSlugPreview(text));
                }
              }}
              placeholder="Ví dụ: Áo kiểu Linen"
            />
            <FieldInput
              label="Slug (duy nhất)"
              value={formSlug}
              onChangeText={(text) => {
                setSlugTouched(true);
                setFormSlug(text);
              }}
              placeholder="ao-kieu-linen"
            />

            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Trạng thái hiển thị</Text>
              <View style={styles.chipGroup}>
                {(['ACTIVE', 'INACTIVE'] as const).map((st) => (
                  <Pressable
                    key={st}
                    onPress={() => setFormStatus(st)}
                    style={[styles.chip, formStatus === st && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, formStatus === st && styles.chipTextActive]}>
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
                disabled={saving}
                onPress={() => setFormOpen(false)}
              />
              <EditorialButton
                label={editingCategory ? 'Lưu thay đổi' : 'Lưu danh mục'}
                size="sm"
                loading={saving}
                onPress={() => void handleSaveCategory()}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Xác nhận xóa danh mục */}
      <AdminConfirmModal
        visible={Boolean(deleteTarget)}
        title="Xác nhận xóa danh mục"
        message="Danh mục sẽ bị xóa khỏi hệ thống. Nếu danh mục đang được gán cho sản phẩm, máy chủ sẽ trả lỗi ràng buộc và giữ nguyên dữ liệu."
        targetLabel={deleteTarget ? `#${deleteTarget.id} · ${deleteTarget.name} (${deleteTarget.slug})` : undefined}
        confirmLabel="Xóa danh mục"
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  panel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  chipGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  chipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  chipText: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '500',
    color: colors.ink,
  },
  chipTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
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
  table: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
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
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  cellPrimary: {
    fontFamily: typography.sans,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  cellMeta: {
    fontFamily: typography.sans,
    fontSize: 12,
    color: colors.muted,
  },
  cellMono: {
    fontFamily: typography.mono,
    fontSize: 12,
    color: colors.muted,
  },
  cardList: { gap: spacing.sm },
  mobileCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
    padding: spacing.md,
  },
  mobileCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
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
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  modalTitle: {
    fontFamily: typography.serif,
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
  },
  modalClose: {
    width: 30,
    height: 30,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  fieldLabel: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});
