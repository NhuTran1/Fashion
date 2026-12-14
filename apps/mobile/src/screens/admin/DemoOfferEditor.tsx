import { fashionApi } from '../../api/client';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EditorialButton, FieldInput } from '../../components/UiPrimitives';
import { demoOfferPrice, isDemoOffer } from '../../mock/demoMerchandising';
import { useApp } from '../../state/AppContext';
import { colors, radius, spacing } from '../../theme/tokens';
import type { EntityId, Variant } from '../../types/api';
import { formatVnd } from '../../utils/format';

/** Quản lý mã minh họa cho một SKU từ trang sản phẩm hoặc tồn kho Admin. */
export function DemoOfferEditor({ productId, variant }: { productId: EntityId; variant: Variant }) {
  const { user, demoOffers, updateDemoOffer, showToast } = useApp();
  const existing = demoOffers.find(({ sku }) => sku === variant.sku);
  const [code, setCode] = useState(existing?.code ?? '');
  const [percent, setPercent] = useState(existing ? String(existing.percent) : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState('30');
  const [limit, setLimit] = useState('100');
  const mock = fashionApi.isMockMode();
  useEffect(() => {
    setCode(existing?.code ?? '');
    setPercent(existing ? String(existing.percent) : '');
    setLimit(String(existing?.maxUses ?? 100));
  }, [existing]);
  if (user?.role !== 'ADMIN') return null;

  /** Cập nhật mã cho biến thể rồi đồng bộ lại giao diện quản trị. */
  const save = async (remove = false) => {
    const offer = { sku: variant.sku, productId, variantId: variant.id, code: code.trim().toUpperCase(), percent: Number(percent) };
    if (!remove && (!isDemoOffer(offer) || !/^\d+$/.test(percent) ||
      (!mock && (!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 365 ||
        !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100000)))) {
      setError('Kiểm tra mã, mức giảm 1–90%, thời hạn 1–365 ngày và giới hạn 1–100.000 lượt.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (remove) {
        if (!mock) await fashionApi.removeOffer(variant.id);
        updateDemoOffer(variant.sku);
      } else {
        const saved = mock ? offer : await fashionApi.saveOffer(variant.id, {
          code: offer.code, percent: offer.percent, validDays: Number(days), maxUses: Number(limit),
        });
        updateDemoOffer(variant.sku, saved);
      }
      showToast('success', remove ? 'Đã gỡ mã giảm giá.' : 'Đã lưu mã ' + offer.code + '.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật mã giảm giá.');
    } finally {
      setBusy(false);
    }
  };

  return <View style={styles.panel}>
    <Text style={styles.title}>Mã giảm giá · {variant.sku}</Text>
    <Text style={styles.muted}>Khách có thể dùng mã khi chọn đúng màu và cỡ còn hàng.</Text>
    {existing ? <Text style={styles.saved}>Đang hiển thị {existing.code} · −{existing.percent}% · {formatVnd(demoOfferPrice(variant, existing))}</Text> : null}
    <View style={styles.row}>
      <View style={styles.field}><FieldInput label="Mã ưu đãi SKU" value={code} onChangeText={setCode} maxLength={24} placeholder="Ví dụ NS-HE20" /></View>
      <View style={styles.field}><FieldInput label="Mức giảm (%)" value={percent} onChangeText={setPercent} maxLength={2} keyboardType="number-pad" /></View>
    </View>
    {!mock ? <View style={styles.row}>
      <View style={styles.field}><FieldInput label="Hiệu lực từ hôm nay (ngày)" value={days} onChangeText={setDays} keyboardType="number-pad" /></View>
      <View style={styles.field}><FieldInput label="Tổng lượt dùng" value={limit} onChangeText={setLimit} keyboardType="number-pad" /></View>
    </View> : null}
    {existing?.expiresAt ? <Text style={styles.muted}>Hết hạn {new Date(existing.expiresAt).toLocaleDateString('vi-VN')} · Đã dùng {existing.uses}/{existing.maxUses} lượt</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
    <View style={styles.row}>
      <EditorialButton label="Lưu mã" compact loading={busy} onPress={() => void save()} />
      {existing ? <EditorialButton label="Gỡ mã" compact disabled={busy} variant="secondary" onPress={() => void save(true)} /> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, borderRadius: radius.sm, backgroundColor: '#faf2e8', borderWidth: 1, borderColor: '#ead9c0', gap: spacing.sm },
  title: { color: '#593e32', fontWeight: '800', fontSize: 15 },
  muted: { color: '#684e3f', fontSize: 13, lineHeight: 19 },
  saved: { color: '#743a2c', fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  field: { flex: 1, minWidth: 140 },
});
