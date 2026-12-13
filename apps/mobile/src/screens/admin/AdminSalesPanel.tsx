import React, { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { fashionApi } from '../../api/client';
import { EditorialButton, StateCard } from '../../components/UiPrimitives';
import { demoSalesReport } from '../../mock/demoMerchandising';
import { useApp } from '../../state/AppContext';
import { colors, radius, spacing } from '../../theme/tokens';
import type { OrderStatus, SalesReport } from '../../types/api';
import { formatVnd, getOrderStatusLabel } from '../../utils/format';
import { AdminProductThumbnail } from './AdminProductControls';

type Period = 7 | 30 | 90;
type Metric = 'sales' | 'orders' | 'delivered' | 'signIns' | 'newCustomers';
type ReportRow = SalesReport['rows'][number];
const PERIODS: Period[] = [7, 30, 90];
const ORDER_STATES: OrderStatus[] = ['PENDING', 'CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERED', 'CANCELLED'];
const CHARTS: Array<{ key: Metric; title: string; tint: string }> = [
  { key: 'sales', title: 'Doanh số COD', tint: '#0e8a57' },
  { key: 'orders', title: 'Đơn đã đặt', tint: '#3e63af' },
  { key: 'delivered', title: 'Đơn đã giao và thu COD', tint: '#a56810' },
  { key: 'signIns', title: 'Khách đăng nhập', tint: '#774cb2' },
  { key: 'newCustomers', title: 'Tài khoản khách mới', tint: '#217d8b' },
];

/** Tổng hợp số liệu theo ngày, hình ảnh sản phẩm và các lối xử lý nhanh. */
export function AdminSalesPanel({ onOrders, onInventory, onReturns, onProducts }: {
  onOrders: () => void; onInventory: () => void; onReturns: () => void; onProducts: (name: string) => void;
}) {
  const { handleApiError } = useApp();
  const { width } = useWindowDimensions();
  const [days, setDays] = useState<Period>(30);
  const [sample, setSample] = useState(true);
  const [report, setReport] = useState<SalesReport>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setReport(undefined);
    void fashionApi.getSalesReport(days).then((data) => {
      if (active) setReport(data);
    }).catch((err) => {
      if (active) setError(handleApiError(err, 'Không tải được số liệu cửa hàng.'));
    });
    return () => { active = false; };
  }, [days, handleApiError, revision]);

  /** Xuất từng ngày trong khoảng đang chọn, gồm cả những ngày không phát sinh số liệu. */
  const exportReport = (data: SalesReport) => {
    const rows = data.rows.map(({ date, orders, delivered, cancelled, sales, signIns, newCustomers }) =>
      [date, orders, delivered, cancelled, sales, signIns, newCustomers].join(','));
    const csv = ['Ngày,Đơn đặt,Đã giao và thu COD,Đơn hủy,Doanh số VND,Khách đăng nhập,Tài khoản mới', ...rows].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = (sample ? 'bao-cao-du-lieu-mau-' : 'bao-cao-cua-hang-') + data.days + '-ngay.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const current = report?.days === days ? (sample ? demoSalesReport(report) : report) : undefined;
  return <View style={styles.stack}>
    <View style={styles.summary}>
      <View style={{ flex: 1, minWidth: 230, gap: 4 }}>
        <Text style={styles.title}>Hiệu quả cửa hàng</Text>
        <Text style={styles.muted}>{sample
          ? 'Dữ liệu mẫu để trình diễn biểu đồ. Tồn kho và ảnh dùng catalog hiện tại.'
          : 'Dữ liệu thực theo ngày đặt, giờ Việt Nam. Doanh số là COD mô phỏng của đơn đã giao.'}</Text>
      </View>
      <View style={styles.actions}>
        {PERIODS.map((period) => <EditorialButton key={period} label={period + ' ngày'} compact
          variant={days === period ? 'primary' : 'secondary'} onPress={() => setDays(period)} />)}
        <EditorialButton label="Làm mới" variant="secondary" compact onPress={() => setRevision((value) => value + 1)} />
        {Platform.OS === 'web' && current ? <EditorialButton label="Xuất CSV" variant="secondary" compact onPress={() => exportReport(current)} /> : null}
      </View>
    </View>
    <View style={styles.actions}>
      <EditorialButton label="Dữ liệu mẫu" compact variant={sample ? 'primary' : 'secondary'} onPress={() => setSample(true)} />
      <EditorialButton label="Dữ liệu thật" compact variant={!sample ? 'primary' : 'secondary'} onPress={() => setSample(false)} />
    </View>
    {error ? <StateCard kind="error" title="Không tải được báo cáo" message={error} actionLabel="Thử lại"
      onAction={() => setRevision((value) => value + 1)} /> : !current ? <StateCard kind="loading" title="Đang tổng hợp số liệu" /> : <>
      <View style={styles.grid}>
        {[
          ['Doanh số COD', formatVnd(current.sales)],
          ['Đơn đã đặt', current.orders],
          ['Đơn đã giao và thu COD', current.delivered],
          ['Đơn hủy', current.rows.reduce((sum, row) => sum + row.cancelled, 0)],
          ['Khách mua lại', current.repeatCustomers],
          ['Khách đăng nhập lại', current.repeatSignIns],
        ].map(([label, value]) => <View key={label} style={styles.stat}>
          <Text style={styles.muted}>{label}</Text><Text style={styles.value}>{value}</Text>
        </View>)}
      </View>

      <View style={styles.grid}>
        {CHARTS.map(({ key, title, tint }) => <View key={key} style={[styles.panel, { width: width >= 1180 ? '49%' : '100%' }]}>
          <Text style={styles.heading}>{title} theo ngày</Text>
          <DailyChart rows={current.rows} metric={key} tint={tint} />
        </View>)}
        <View style={[styles.panel, { width: width >= 1180 ? '49%' : '100%' }]}>
          <Text style={styles.heading}>Trạng thái đơn trong kỳ</Text>
          {ORDER_STATES.map((status) => {
            const count = current.statuses.find((row) => row.status === status)?.count ?? 0;
            const percent = current.orders ? Math.round(count / current.orders * 100) : 0;
            return <View key={status} style={styles.row}>
              <Text style={styles.rowLabel}>{getOrderStatusLabel(status)}</Text>
              <View style={styles.track}><View style={[styles.fill, { width: (percent + '%') as `${number}%` }]} /></View>
              <Text style={styles.rowNumber}>{count}</Text>
            </View>;
          })}
        </View>
      </View>
      <Text style={styles.muted}>Khách đăng nhập theo ngày được đếm một lần mỗi ngày. Lượt xem ẩn danh không có trong báo cáo.</Text>

      <View style={styles.panel}>
        <View style={styles.summary}>
          <Text style={styles.heading}>Tồn kho đang bán</Text>
          <EditorialButton label="Mở tồn kho" compact variant="secondary" onPress={onInventory} />
        </View>
        <Text style={styles.muted}>{current.stock.units} món · {current.stock.skus} SKU · {current.stock.low} sắp hết · {current.stock.out} hết hàng</Text>
        {current.stock.alerts.length === 0 ? <Text style={styles.muted}>Không có SKU sắp hết hoặc hết hàng.</Text> :
          current.stock.alerts.map((item) => <View key={item.id} style={styles.row}>
            <AdminProductThumbnail name={item.productName} url={item.imageUrl} size={48} />
            <Text style={styles.rowLabel}>{item.productName} · {item.sku}</Text>
            <Text style={{ color: item.stockQuantity ? colors.warning : colors.danger }}>{item.stockQuantity ? 'Còn ' + item.stockQuantity : 'Hết hàng'}</Text>
          </View>)}
      </View>

      <View style={styles.panel}>
        <Text style={styles.heading}>{sample ? 'Sản phẩm bán nhiều · mẫu' : 'Sản phẩm bán nhiều'}</Text>
        {current.top.length === 0 ? <Text style={styles.muted}>Kỳ này chưa có đơn giao và thu COD.</Text> :
          current.top.map((item) => <Pressable key={item.id} accessibilityRole="button"
            accessibilityLabel={'Quản lý ' + item.name} onPress={() => onProducts(item.name)} style={styles.row}>
            <AdminProductThumbnail name={item.name} url={item.imageUrl} size={54} />
            <Text style={styles.rowLabel}>{item.name}</Text>
            <Text>{item.units} món · {formatVnd(item.sales)}</Text>
          </Pressable>)}
      </View>

      <View style={styles.panel}>
        <Text style={styles.heading}>Sản phẩm mới đăng</Text>
        {current.featured.length === 0 ? <Text style={styles.muted}>Chưa có sản phẩm đang bán kèm ảnh.</Text> :
          <View style={styles.grid}>
            {current.featured.map((item) => <Pressable key={item.id} accessibilityRole="button"
              accessibilityLabel={'Quản lý ' + item.name} onPress={() => onProducts(item.name)} style={styles.productTile}>
              <AdminProductThumbnail name={item.name} url={item.imageUrl} size={60} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.productName} numberOfLines={2}>{item.name}</Text>
                <Text style={styles.muted}>{item.category} · {item.stock} món</Text>
              </View>
            </Pressable>)}
          </View>}
      </View>
      <View style={styles.actions}>
        <EditorialButton label="Mở đơn hàng" compact variant="secondary" onPress={onOrders} />
        <EditorialButton label={'Đổi trả chờ xử lý (' + current.pendingReturns + ')'} compact variant="secondary" onPress={onReturns} />
      </View>
    </>}
  </View>;
}

/** Vẽ mỗi ngày một cột và cho phép chạm vào cột để đọc số cụ thể. */
function DailyChart({ rows, metric, tint }: { rows: ReportRow[]; metric: Metric; tint: string }) {
  const [selected, setSelected] = useState<string>();
  const data = [...rows].reverse();
  const maximum = Math.max(0, ...data.map((row) => Number(row[metric])));
  const dateLabel = (day: string) => day.slice(8) + '/' + day.slice(5, 7);
  const format = (value: number) => metric === 'sales' ? formatVnd(String(value)) : value.toLocaleString('vi-VN');
  const display = data.find(({ date }) => date === selected) ?? data.at(-1);
  const axisInterval = data.length <= 7 ? 1 : data.length <= 30 ? 5 : 10;

  return <View style={{ gap: spacing.sm }}>
    <Text accessibilityLiveRegion="polite" style={styles.chartReading}>{display ? dateLabel(display.date) + ' · ' + format(Number(display[metric])) : 'Chưa có dữ liệu'}</Text>
    <View style={{ flexDirection: 'row' }}>
      <View style={styles.axis}><Text style={styles.axisText}>{format(maximum)}</Text><Text style={styles.axisText}>0</Text></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={data.length > 7} style={{ flex: 1 }}
        contentContainerStyle={[styles.plot, data.length <= 7 && { flexGrow: 1 }]} keyboardShouldPersistTaps="handled">
        {data.map((row, index) => {
          const active = display?.date === row.date;
          const value = Number(row[metric]);
          return <Pressable key={row.date} onPress={() => setSelected(row.date)}
            accessibilityRole="button" accessibilityState={{ selected: active }}
            accessibilityLabel={dateLabel(row.date) + ', ' + format(value)}
            style={[styles.column, data.length <= 7 && { flex: 1 }]}>
            <View style={styles.columnBody}>
              <View style={[styles.bar, { backgroundColor: value ? tint : colors.borderStrong,
                height: value && maximum ? Math.max(4, value / maximum * 108) : 2, opacity: active || !value ? 1 : 0.64 }]} />
            </View>
            <Text style={styles.axisText}>{index % axisInterval === 0 || active ? dateLabel(row.date) : ' '}</Text>
          </Pressable>;
        })}
      </ScrollView>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  summary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  panel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.lg, gap: spacing.md },
  stat: { minWidth: 135, flexBasis: 150, flexGrow: 1, gap: spacing.sm, padding: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm },
  title: { color: colors.ink, fontSize: 25, fontWeight: '800' },
  heading: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  value: { color: '#144437', fontWeight: '800', fontSize: 23 },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: 6, borderBottomWidth: 1, borderColor: colors.border },
  rowLabel: { flex: 2, minWidth: 100, fontWeight: '600', color: colors.ink },
  rowNumber: { minWidth: 24, textAlign: 'right', fontWeight: '700', color: colors.ink },
  track: { minWidth: 45, flex: 2, height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.accent },
  chartReading: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  axis: { height: 116, justifyContent: 'space-between', paddingRight: spacing.sm },
  axisText: { color: colors.muted, fontSize: 10, lineHeight: 15 },
  plot: { minHeight: 133, flexDirection: 'row' },
  column: { minWidth: 32, alignItems: 'center' },
  columnBody: { width: '100%', height: 116, borderBottomWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: 15, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  productTile: { minWidth: 205, flexBasis: 260, flexGrow: 1, padding: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    borderRadius: radius.sm, backgroundColor: colors.surfaceSoft, borderWidth: 1, borderColor: colors.border },
  productName: { color: colors.ink, fontWeight: '700' },
});
