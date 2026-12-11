import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { EditorialButton, GarmentArtwork, StateCard } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, spacing, typography } from '../../theme/tokens';
import { Paginated, Product } from '../../types/api';
import { formatVnd } from '../../utils/format';

/** Xem và quản lý sản phẩm yêu thích đã lưu theo tài khoản. */
export function WishlistScreen(): React.ReactElement {
  const { user, navigate, handleApiError } = useApp();
  const [result, setResult] = useState<Paginated<Product>>();
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState<string>();

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError(undefined);
    try {
      const next = await fashionApi.listWishlist(page);
      setResult((current) => page === 1 || !current
        ? next
        : { ...next, items: [...current.items, ...next.items] });
    } catch (err) {
      setError(handleApiError(err, 'Không tải được danh sách yêu thích.'));
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER') void load();
  }, [load, user?.id, user?.role]);

  const remove = async (product: Product) => {
    setRemoving(product.id);
    setError(undefined);
    try {
      await fashionApi.setWishlistItem(product.id, false);
      await load();
    } catch (err) {
      setError(handleApiError(err, 'Không thể bỏ yêu thích.'));
    } finally {
      setRemoving(undefined);
    }
  };

  if (user?.role !== 'CUSTOMER') {
    return <StateCard kind="empty" title="Đăng nhập tài khoản khách hàng" actionLabel="Đăng nhập"
      onAction={() => navigate({ name: 'auth', mode: 'login' })} />;
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.title}>Sản phẩm yêu thích</Text>
      {error ? <StateCard kind="error" title="Có lỗi khi cập nhật danh sách" message={error}
        actionLabel="Tải lại" onAction={() => void load()} /> : null}
      {!result && loading ? <StateCard kind="loading" title="Đang tải sản phẩm đã lưu" /> : null}
      {result?.items.length === 0 && !loading ? (
        <StateCard kind="empty" title="Bạn chưa lưu sản phẩm nào" actionLabel="Xem sản phẩm"
          onAction={() => navigate({ name: 'catalog', view: 'products' })} />
      ) : null}
      {result?.items.map((product) => {
        const available = product.variants.filter((variant) => variant.stockQuantity > 0);
        const price = available.reduce<undefined | string>((lowest, variant) =>
          lowest === undefined || Number(variant.price) < Number(lowest) ? variant.price : lowest, undefined);
        return (
          <View key={product.id} style={styles.item}>
            <View style={styles.thumbnail}>
              <GarmentArtwork uri={product.images[0]?.url} altText={product.name} height={106} />
            </View>
            <View style={styles.details}>
              <Text style={styles.name}>{product.name}</Text>
              <Text style={styles.meta}>{price ? `Từ ${formatVnd(price)}` : 'Hết hàng'}</Text>
              <View style={styles.actions}>
                <EditorialButton label="Chọn màu và size" compact
                  onPress={() => navigate({ name: 'product', productId: product.id })} />
                <EditorialButton label="Bỏ yêu thích" compact variant="ghost"
                  disabled={loading || Boolean(removing)} loading={removing === product.id}
                  onPress={() => void remove(product)} />
              </View>
            </View>
          </View>
        );
      })}
      {result && result.items.length < result.total ? (
        <EditorialButton label="Tải thêm" variant="secondary" loading={loading}
          disabled={Boolean(removing)} onPress={() => void load(result.page + 1)} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md, width: '100%', maxWidth: 920, alignSelf: 'center' },
  title: { fontFamily: typography.serif, fontSize: 28, color: colors.ink },
  item: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: radius.lg,
    padding: spacing.sm, borderWidth: 1, borderColor: colors.border, gap: spacing.md },
  thumbnail: { width: 82 },
  details: { flex: 1, gap: spacing.xs, justifyContent: 'center' },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  meta: { color: colors.muted },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
});
