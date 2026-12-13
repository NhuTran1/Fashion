import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EditorialButton, FieldInput, GarmentArtwork } from '../../components/UiPrimitives';
import { colors, spacing } from '../../theme/tokens';
import type { AdminProductFilters, Category } from '../../types/api';

const stockFilters = [[undefined, 'Mọi mức tồn'], ['LOW', 'Sắp hết (1–5)'], ['OUT', 'Hết hàng'], ['AVAILABLE', 'Còn trên 5']] as const;
const statusFilters = [[undefined, 'Mọi trạng thái'], ['ACTIVE', 'Đang bật'], ['INACTIVE', 'Đang ẩn']] as const;

/** Tìm tên hoặc SKU và áp dụng bộ lọc trên toàn bộ dữ liệu quản trị. */
export function AdminProductControls({ filters, onChange, categories, inventory }: {
  filters: AdminProductFilters;
  onChange: (next: AdminProductFilters) => void;
  categories?: Category[];
  inventory?: boolean;
}) {
  const [query, setQuery] = useState(filters.q ?? '');
  const submit = () => onChange({ ...filters, q: query.trim() || undefined });
  return <View style={{ gap: spacing.sm }}>
    <FieldInput label="Tên sản phẩm hoặc SKU" placeholder="Ví dụ sơ mi, AD-DOSON"
      value={query} onChangeText={setQuery} maxLength={100} onSubmitEditing={submit} />
    <View style={styles.row}>
      <EditorialButton label="Tìm" compact onPress={submit} />
      {Object.values(filters).some(Boolean) ? <EditorialButton label="Bỏ lọc" compact variant="secondary"
        onPress={() => { setQuery(''); onChange({}); }} /> : null}
    </View>
    <View style={styles.row}>
      {inventory
        ? stockFilters.map(([value, label]) => <EditorialButton key={label} label={label} compact
          variant={filters.stock === value ? 'primary' : 'secondary'} onPress={() => onChange({ ...filters, stock: value })} />)
        : statusFilters.map(([value, label]) => <EditorialButton key={label} label={label} compact
          variant={filters.status === value ? 'primary' : 'secondary'} onPress={() => onChange({ ...filters, status: value })} />)}
    </View>
    {categories?.length ? <View style={styles.row}>
      <EditorialButton label="Mọi danh mục" compact variant={filters.categoryId ? 'secondary' : 'primary'}
        onPress={() => onChange({ ...filters, categoryId: undefined })} />
      {categories.map(({ id, name }) => <EditorialButton key={id} label={name} compact
        variant={filters.categoryId === id ? 'primary' : 'secondary'} onPress={() => onChange({ ...filters, categoryId: id })} />)}
    </View> : null}
  </View>;
}

/** Điều hướng dựa trên tổng số sản phẩm khớp bộ lọc. */
export function AdminProductPagination({ page, total, pageSize, onChange }: {
  page: number; total: number; pageSize: number; onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <View style={styles.row}>
    <Text style={{ color: colors.muted }}>{total} sản phẩm{pages > 1 ? ' · Trang ' + page + '/' + pages : ''}</Text>
    {pages > 1 ? <>
      <EditorialButton label="Trang trước" disabled={page <= 1} compact variant="secondary" onPress={() => onChange(page - 1)} />
      <EditorialButton label="Trang sau" disabled={page >= pages} compact variant="secondary" onPress={() => onChange(page + 1)} />
    </> : null}
  </View>;
}

/** Hiện ảnh mẫu ở các danh sách quản trị với cùng kích thước và văn bản thay thế. */
export function AdminProductThumbnail({ url, name, size = 64 }: { url?: string | null; name: string; size?: number }) {
  return <View style={{ width: size, height: size, flexShrink: 0, overflow: 'hidden', borderRadius: 8,
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border }}>
    <GarmentArtwork uri={url ?? undefined} altText={name} height={size} hideCaption frameless />
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
});
