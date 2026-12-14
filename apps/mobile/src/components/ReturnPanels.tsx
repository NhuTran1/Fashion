import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fashionApi } from '../api/client';
import { useApp } from '../state/AppContext';
import { displayProductName } from '../utils/format';
import { colors, radius, spacing } from '../theme/tokens';
import type { Order, OrderReturn, Paginated, ReturnKind, ReturnStatus } from '../types/api';
import { EditorialButton, FieldInput, StateCard, StatusBadge } from './UiPrimitives';

const LABELS: Record<ReturnStatus, string> = {
  REQUESTED: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối', RECEIVED: 'Đã nhận lại hàng',
};

function RequestDetails({ request }: { request: OrderReturn }) {
  return <>
    <Text>{request.kind === 'EXCHANGE' ? 'Đổi hàng' : 'Trả hàng'} · {displayProductName(request.productName)} ({request.sku}) × {request.quantity}</Text>
    <StatusBadge label={LABELS[request.status]} tone={request.status === 'REJECTED' ? 'warning' : 'accent'} />
    <Text>{request.reason}</Text>
    {request.note ? <Text>Phản hồi của cửa hàng · {request.note}</Text> : null}
  </>;
}

export function CustomerReturnsPanel({ order }: { order: Order }) {
  const { handleApiError } = useApp();
  const [requests, setRequests] = useState<OrderReturn[]>();
  const [itemId, setItemId] = useState<string>();
  const [kind, setKind] = useState<ReturnKind>('EXCHANGE');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try { setRequests(await fashionApi.listOrderReturns(order.id)); }
    catch (err) { setError(handleApiError(err, 'Không tải được yêu cầu đổi trả.')); }
  }, [handleApiError, order.id]);
  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    if (!itemId) return;
    setBusy(true);
    setError('');
    try {
      const request = await fashionApi.requestOrderReturn(order.id, { itemId, kind, reason: reason.trim() });
      setRequests((current) => [request, ...(current ?? [])]);
      setItemId(undefined);
      setReason('');
    } catch (err) {
      setError(handleApiError(err, 'Không gửi được yêu cầu đổi trả.'));
    } finally { setBusy(false); }
  };

  const available = requests ? order.items.filter((item) => !requests.some((request) => request.itemId === item.id)) : [];
  return <View style={customerStyles.panel}>
    <Text style={customerStyles.heading}>Đổi trả sau khi giao</Text>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
    {!requests && !error ? <StateCard kind="loading" title="Đang tải thông tin đổi trả" /> : null}
    {!requests && error ? <EditorialButton label="Tải lại yêu cầu đổi trả" variant="ghost" compact onPress={() => void load()} /> : null}
    {requests?.length ? <View style={customerStyles.group}>
      <Text style={customerStyles.subheading}>Yêu cầu đã gửi</Text>
      {requests.map((request) => <View key={request.id} style={customerStyles.request}>
        <View style={customerStyles.line}>
          <View style={customerStyles.itemInfo}>
            <Text style={customerStyles.subheading}>{displayProductName(request.productName)}</Text>
            <Text style={customerStyles.muted}>{request.kind === 'EXCHANGE' ? 'Đổi hàng' : 'Trả hàng'} · {request.quantity} món</Text>
          </View>
          <StatusBadge label={LABELS[request.status]} tone={request.status === 'REJECTED' ? 'warning' : 'accent'} />
        </View>
        <Text style={customerStyles.muted}>Lý do: {request.reason}</Text>
        {request.note ? <View style={customerStyles.reply}>
          <Text style={customerStyles.subheading}>Phản hồi của cửa hàng</Text>
          <Text style={customerStyles.muted}>{request.note}</Text>
        </View> : null}
      </View>)}
    </View> : null}
    {available.length ? <View style={customerStyles.group}>
      <Text style={customerStyles.subheading}>Sản phẩm có thể đổi trả</Text>
      {available.map((item) => <View key={item.id} style={customerStyles.request}>
        <View style={customerStyles.line}>
          <View style={customerStyles.itemInfo}>
            <Text style={customerStyles.subheading}>{displayProductName(item.name)}</Text>
            <Text style={customerStyles.muted}>Màu {item.color} · Cỡ {item.size} · {item.quantity} món</Text>
          </View>
          <EditorialButton label={itemId === item.id ? 'Đóng' : 'Yêu cầu đổi trả'} variant="secondary" compact disabled={busy}
            onPress={() => { setItemId(itemId === item.id ? undefined : item.id); setReason(''); setKind('EXCHANGE'); }} />
        </View>
        {itemId === item.id ? <View style={customerStyles.reply}>
          <View style={customerStyles.buttons}>
            <EditorialButton label="Đổi hàng" compact variant={kind === 'EXCHANGE' ? 'primary' : 'secondary'} onPress={() => setKind('EXCHANGE')} disabled={busy} />
            <EditorialButton label="Trả hàng" compact variant={kind === 'RETURN' ? 'primary' : 'secondary'} onPress={() => setKind('RETURN')} disabled={busy} />
          </View>
          <FieldInput label={kind === 'EXCHANGE' ? 'Lý do và cỡ muốn đổi' : 'Lý do trả hàng'} value={reason} onChangeText={setReason} multiline maxLength={500} />
          <EditorialButton label="Gửi yêu cầu" compact disabled={reason.trim().length < 5} loading={busy} onPress={() => void submit()} />
        </View> : null}
      </View>)}
    </View> : null}
  </View>;
}

export function AdminReturnsPanel() {
  const { handleApiError } = useApp();
  const [page, setPage] = useState<Paginated<OrderReturn>>();
  const [active, setActive] = useState<OrderReturn>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async (number = 1) => {
    setError('');
    try { setPage(await fashionApi.listAdminReturns(number)); }
    catch (err) { setError(handleApiError(err, 'Không tải được danh sách đổi trả.')); }
  }, [handleApiError]);
  useEffect(() => { void load(); }, [load]);

  const update = async (status: Exclude<ReturnStatus, 'REQUESTED'>) => {
    if (!active) return;
    setBusy(true);
    setError('');
    try {
      await fashionApi.updateAdminReturn(active.id, status, note.trim());
      setActive(undefined);
      await load(page?.page);
    } catch (err) {
      setError(handleApiError(err, 'Không cập nhật được yêu cầu.'));
    } finally { setBusy(false); }
  };

  return <View style={{ gap: spacing.md, padding: spacing.md, backgroundColor: colors.surface }}>
    <Text style={{ fontSize: 22, fontWeight: '700' }}>Yêu cầu đổi trả</Text>
    <Text>Trạng thái ghi nhận xử lý và nhận hàng trong demo.</Text>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
    {!page && !error ? <StateCard kind="loading" title="Đang tải yêu cầu" /> : null}
    {page?.items.length === 0 ? <Text>Chưa có yêu cầu đổi trả.</Text> : null}
    {page?.items.map((request) => <View key={request.id} style={{ paddingVertical: spacing.sm, gap: spacing.xs, borderBottomWidth: 1, borderColor: colors.border }}>
      <Text>Đơn #{request.orderId}</Text>
      <RequestDetails request={request} />
      {request.status === 'REQUESTED' || request.status === 'APPROVED' ? (
        <EditorialButton label="Xử lý yêu cầu" variant="secondary" compact disabled={busy} onPress={() => { setNote(''); setActive(request); }} />
      ) : null}
      {active?.id === request.id ? <>
        <FieldInput label="Ghi chú cho khách" value={note} onChangeText={setNote} maxLength={500} />
        {request.status === 'REQUESTED' ? (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <EditorialButton label="Duyệt" compact loading={busy} onPress={() => void update('APPROVED')} />
            <EditorialButton label="Từ chối" compact variant="danger" disabled={busy || !note.trim()} onPress={() => void update('REJECTED')} />
          </View>
        ) : <EditorialButton label="Xác nhận đã nhận hàng" compact loading={busy} onPress={() => void update('RECEIVED')} />}
      </> : null}
    </View>)}
    {page && page.page > 1 ? <EditorialButton label="Trang trước" compact variant="ghost" disabled={busy}
      onPress={() => { setActive(undefined); void load(page.page - 1); }} /> : null}
    {page && page.page * page.pageSize < page.total ? <EditorialButton label="Trang sau" compact variant="ghost" disabled={busy}
      onPress={() => { setActive(undefined); void load(page.page + 1); }} /> : null}
  </View>;
}

const customerStyles = StyleSheet.create({
  panel: { borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1,
    borderColor: colors.border, padding: spacing.md, gap: spacing.md },
  heading: { color: colors.ink, fontSize: 20, fontWeight: '800' },
  group: { gap: spacing.sm },
  subheading: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  request: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, gap: spacing.sm },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  itemInfo: { flex: 1, minWidth: 170, gap: spacing.xs },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  reply: { padding: spacing.sm, backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, gap: spacing.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
