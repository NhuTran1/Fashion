import React, { useState } from 'react';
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
  if (user?.role !== 'ADMIN') return null;

  /** Chỉ lưu mã hợp lệ và duy nhất trong dữ liệu trình diễn. */
  const save = () => {
    const offer = { sku: variant.sku, productId, code: code.trim().toUpperCase(), percent: Number(percent) };
    if (!isDemoOffer(offer) || !/^\d+$/.test(percent)) {
      setError('Mã dùng 3–24 ký tự A–Z, 0–9 hoặc dấu gạch ngang. Mức giảm từ 1% đến 90%.');
      return;
    }
    if (demoOffers.some((item) => item.sku !== variant.sku && item.code === offer.code)) {
      setError('Mã này đã gắn với một SKU khác.');
      return;
    }
    updateDemoOffer(variant.sku, offer);
    setCode(offer.code);
    setPercent(String(offer.percent));
    setError('');
    showToast('success', 'Đã lưu mã demo ' + offer.code + '.');
  };

  return <View style={styles.panel}>
    <Text style={styles.title}>Khuyến mãi demo · {variant.sku}</Text>
    <Text style={styles.muted}>Mã minh họa hiển thị trên trang Giảm giá của trình duyệt này khi SKU đang bán và còn hàng. Tổng tiền đơn vẫn dùng giá niêm yết.</Text>
    {existing ? <Text style={styles.saved}>Đang hiển thị {existing.code} · −{existing.percent}% · {formatVnd(demoOfferPrice(variant, existing))}</Text> : null}
    <View style={styles.row}>
      <View style={styles.field}><FieldInput label="Mã ưu đãi SKU" value={code} onChangeText={setCode} maxLength={24} placeholder="Ví dụ SOI-HE20" /></View>
      <View style={styles.field}><FieldInput label="Mức giảm (%)" value={percent} onChangeText={setPercent} maxLength={2} keyboardType="number-pad" /></View>
    </View>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
    <View style={styles.row}>
      <EditorialButton label="Lưu ưu đãi demo" compact onPress={save} />
      {existing ? <EditorialButton label="Gỡ ưu đãi demo" compact variant="secondary" onPress={() => {
        updateDemoOffer(variant.sku);
        setCode('');
        setPercent('');
        setError('');
      }} /> : null}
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
