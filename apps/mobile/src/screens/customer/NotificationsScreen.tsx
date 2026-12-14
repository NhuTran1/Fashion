import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { EditorialButton, StateCard } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, spacing } from '../../theme/tokens';
import type { Order } from '../../types/api';
import { getOrderStatusLabel, getPaymentStatusLabel } from '../../utils/format';

const notificationKey = (order: Order) => [order.id, order.status, order.paymentStatus].join(':');

/** Theo dõi cập nhật của các đơn gần đây thuộc tài khoản đang đăng nhập. */
export function useOrderNotifications(userId?: string, refreshOnScreen?: string) {
  const [data, setData] = useState<{ owner: string; orders: Order[] }>();
  const [read, setRead] = useState<{ owner: string; keys: string[] }>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!userId) {
      setData(undefined);
      setRead(undefined);
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const page = await fashionApi.listMyOrders(1, 20);
        if (active) {
          setData({ owner: userId, orders: page.items });
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    };
    setLoading(true);
    try {
      const stored = globalThis.localStorage?.getItem('ns-order-notifications-' + userId);
      if (stored) {
        const keys: unknown = JSON.parse(stored);
        if (Array.isArray(keys) && keys.every((key) => typeof key === 'string')) setRead({ owner: userId, keys });
      }
    } catch {
      // Trạng thái đã xem vẫn hoạt động trong phiên khi không có bộ nhớ trình duyệt.
    }
    void load();
    const interval = setInterval(() => void load(), 60_000);
    return () => { active = false; clearInterval(interval); };
  }, [userId, revision, refreshOnScreen]);

  const markRead = useCallback((order: Order) => {
    if (!userId) return;
    setRead((current) => {
      const keys = [...new Set([...(current?.owner === userId ? current.keys : []), notificationKey(order)])].slice(-100);
      try { globalThis.localStorage?.setItem('ns-order-notifications-' + userId, JSON.stringify(keys)); } catch { /* Dùng trạng thái phiên. */ }
      return { owner: userId, keys };
    });
  }, [userId]);
  const orders = data && data.owner === userId ? data.orders : [];
  const seen = new Set(read && read.owner === userId ? read.keys : []);
  return { orders, seen, markRead, failed, loading, reload: () => setRevision((value) => value + 1) };
}

/** Mở chi tiết đơn từ danh sách cập nhật của khách hàng. */
export function NotificationsScreen({ orders, seen, markRead, failed, loading, reload }: ReturnType<typeof useOrderNotifications>) {
  const { user, navigate } = useApp();
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.heading}>
      <Text style={styles.title}>Thông báo</Text>
      {user?.role === 'CUSTOMER' ? <EditorialButton label="Làm mới" compact variant="secondary" onPress={reload} /> : null}
    </View>
    {user?.role !== 'CUSTOMER' ? <StateCard kind="empty" title="Đăng nhập để xem cập nhật đơn hàng"
      actionLabel="Đăng nhập" onAction={() => navigate({ name: 'auth', mode: 'login' })} />
      : loading && !orders.length ? <StateCard kind="loading" title="Đang tải cập nhật đơn hàng" />
      : failed && !orders.length ? <StateCard kind="error" title="Chưa tải được thông báo" actionLabel="Thử lại" onAction={reload} />
      : !orders.length ? <StateCard kind="empty" title="Chưa có cập nhật đơn hàng" />
      : orders.map((order) => <Pressable key={order.id} accessibilityRole="button"
        style={[styles.card, !seen.has(notificationKey(order)) && styles.unread]} onPress={() => {
          markRead(order);
          navigate({ name: 'order-detail', orderId: order.id });
        }}>
        <Text style={styles.subtitle}>Đơn #{order.id} · {getOrderStatusLabel(order.status)}</Text>
        <Text style={styles.body}>{getPaymentStatusLabel(order.paymentStatus)} · {order.items[0]?.name}</Text>
      </Pressable>)}
  </ScrollView>;
}

export function unreadOrders(data: ReturnType<typeof useOrderNotifications>) {
  return data.orders.filter((order) => !data.seen.has(notificationKey(order))).length;
}

const styles = StyleSheet.create({
  page: { padding: spacing.md, gap: spacing.sm, width: '100%', maxWidth: 850, alignSelf: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { fontSize: 26, color: colors.ink, fontWeight: '800' },
  card: { gap: 5, padding: spacing.md, borderRadius: radius.md, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface },
  unread: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  subtitle: { fontSize: 15, color: colors.ink, fontWeight: '700' },
  body: { color: colors.muted },
});
