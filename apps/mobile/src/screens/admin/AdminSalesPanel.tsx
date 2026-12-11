import React, { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { EditorialButton, StateCard } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, spacing, typography } from '../../theme/tokens';
import type { SalesReport } from '../../types/api';
import { formatVnd } from '../../utils/format';

export function AdminSalesPanel() {
  const { handleApiError } = useApp();
  const [report, setReport] = useState<SalesReport>();
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try { setReport(await fashionApi.getSalesReport()); }
    catch (err) { setError(handleApiError(err, 'Không tải được báo cáo bán hàng.')); }
  }, [handleApiError]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <StateCard kind="error" title="Báo cáo bán hàng" message={error} actionLabel="Tải lại" onAction={() => void load()} />;
  if (!report) return <StateCard kind="loading" title="Đang tổng hợp đơn hàng" />;

  /** Xuất dữ liệu tổng hợp, không bao gồm thông tin người mua. */
  const exportReport = () => {
    const rows = report.rows.map(({ date, orders, delivered, sales }) => [date, orders, delivered, sales].join(','));
    const csv = ['Ngày đặt,Đơn,Đã giao và thu COD,Số tiền VND', ...rows].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bao-cao-ban-hang-demo-30-ngay.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <View style={styles.panel}>
    <Text style={styles.title}>Báo cáo bán hàng trong {report.days} ngày</Text>
    <Text>Đơn được nhóm theo ngày đặt, giờ Việt Nam. Doanh số dùng trạng thái COD mô phỏng của đơn đã giao.</Text>
    <Text style={styles.metric}>{report.orders} đơn · {report.delivered} đã giao và ghi thu COD · {formatVnd(report.sales)}</Text>
    {Platform.OS === 'web' ? <EditorialButton label="Tải CSV" variant="secondary" compact onPress={exportReport} /> : null}
    {report.rows.length ? report.rows.map((row) => (
      <View key={row.date} style={styles.row}>
        <Text>{row.date}</Text><Text>{row.orders} đơn</Text><Text>{row.delivered} đã giao</Text><Text>{formatVnd(row.sales)}</Text>
      </View>
    )) : <Text>Chưa có đơn trong khoảng thời gian này.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, gap: spacing.md, backgroundColor: colors.surface },
  title: { color: colors.ink, fontFamily: typography.serif, fontSize: 24 },
  metric: { color: colors.ink, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.xs, borderBottomWidth: 1, borderColor: colors.border },
});
