import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { fashionApi } from '../api/client';
import { useApp } from '../state/AppContext';
import { colors, spacing } from '../theme/tokens';
import { EditorialButton, FieldInput } from './UiPrimitives';

const MEASUREMENTS = [['waist', 'Eo'], ['chest', 'Ngực'], ['hip', 'Mông']] as const;

export function SizeAdvice({ productId, onSelectSize }: { productId: string; onSelectSize: (size: string) => void }) {
  const { handleApiError } = useApp();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ waist: '', chest: '', hip: '' });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ sizes: string[]; checked: string[] }>();
  const [error, setError] = useState('');

  /** So bảng số đo của sản phẩm theo các thông số người dùng đã nhập. */
  const submit = async () => {
    const measures = Object.fromEntries(Object.entries(values).filter(([, value]) => value).map(([key, value]) => [key, Number(value)]));
    if (Object.values(measures).some((value) => value < 30 || value > 250)) {
      setError('Nhập số đo từ 30 đến 250 cm.');
      return;
    }
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      setResult(await fashionApi.checkSize({ productId, ...measures }));
    } catch (err) {
      setError(handleApiError(err, 'Chưa so được số đo với bảng size.'));
    } finally {
      setBusy(false);
    }
  };

  return <View style={{ gap: spacing.sm }}>
    <EditorialButton label={open ? 'Đóng công cụ gợi ý size' : 'Gợi ý size theo số đo'} compact variant="secondary"
      onPress={() => setOpen(!open)} />
    {open ? <>
      <Text>Nhập ít nhất một số đo cơ thể. So sánh chỉ dùng các khoảng số đo do cửa hàng cung cấp.</Text>
      {MEASUREMENTS.map(([key, label]) => <FieldInput key={key} label={`${label} (cm)`} keyboardType="number-pad"
        maxLength={3} value={values[key]} onChangeText={(value) => {
          setValues({ ...values, [key]: value.replace(/\D/g, '') });
          setResult(undefined);
        }} />)}
      <EditorialButton label="Đối chiếu số đo" compact loading={busy} disabled={!Object.values(values).some(Boolean)}
        onPress={() => void submit()} />
      {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
      {result ? <Text accessibilityLiveRegion="polite">{result.sizes.length
        ? `Size còn hàng khớp số đo ${result.checked.join(', ')} của bạn. Hãy xem số đo còn lại trước khi chọn.`
        : 'Chưa tìm thấy size còn hàng khớp. Hãy kiểm tra số đo và bảng size của sản phẩm.'}</Text> : null}
      {result?.sizes.map((size) => <EditorialButton key={size} label={`Chọn size ${size}`} compact variant="ghost" onPress={() => onSelectSize(size)} />)}
    </> : null}
  </View>;
}
