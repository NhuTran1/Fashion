import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { fashionApi } from '../api/client';
import { useApp } from '../state/AppContext';
import { colors, spacing } from '../theme/tokens';
import type { Order, OrderReturn, Paginated, ReturnKind, ReturnStatus } from '../types/api';
import { EditorialButton, FieldInput, StateCard, StatusBadge } from './UiPrimitives';

const LABELS: Record<ReturnStatus, string> = {
  REQUESTED: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối', RECEIVED: 'Đã nhận lại hàng',
};

function RequestDetails({ request }: { request: OrderReturn }) {
  return <>
    <Text>{request.kind === 'EXCHANGE' ? 'Đổi hàng' : 'Trả hàng'} · {request.productName} ({request.sku}) × {request.quantity}</Text>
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

  return <View style={{ gap: spacing.sm }}>
    <Text style={{ fontWeight: '700' }}>Đổi trả sau khi giao</Text>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
    {!requests ? <EditorialButton label="Tải lại yêu cầu đổi trả" variant="ghost" compact onPress={() => void load()} /> : null}
    {requests?.map((request) => <View key={request.id} style={{ gap: spacing.xs, paddingVertical: spacing.xs }}>
      <RequestDetails request={request} />
    </View>)}
    {requests ? order.items.filter((item) => !requests.some((request) => request.itemId === item.id)).map((item) => (
      <EditorialButton key={item.id} label={`Đổi/trả ${item.name} · ${item.sku}`} compact variant="secondary"
        disabled={busy} onPress={() => { setItemId(item.id); setReason(''); setKind('EXCHANGE'); }} />
    )) : null}
    {itemId ? <>
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        <EditorialButton label="Đổi hàng" compact variant={kind === 'EXCHANGE' ? 'primary' : 'ghost'} onPress={() => setKind('EXCHANGE')} disabled={busy} />
        <EditorialButton label="Trả hàng" compact variant={kind === 'RETURN' ? 'primary' : 'ghost'} onPress={() => setKind('RETURN')} disabled={busy} />
      </View>
      <FieldInput label="Lý do và size bạn muốn đổi nếu có" value={reason} onChangeText={setReason} multiline maxLength={500} />
      <EditorialButton label="Gửi yêu cầu" compact disabled={reason.trim().length < 5}
        loading={busy} onPress={() => void submit()} />
    </> : null}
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
