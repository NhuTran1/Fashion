import React, { useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { AdminReturnsPanel } from '../../components/ReturnPanels';
import { EditorialButton, StateCard } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, spacing } from '../../theme/tokens';
import { AdminCatalogPanel } from './AdminCatalogPanel';
import { AdminInventoryPanel, AdminOrdersPanel, AdminReviewsPanel, AdminUsersPanel } from './AdminOperationsPanels';
import { AdminSalesPanel } from './AdminSalesPanel';

type AdminTab = 'orders' | 'catalog' | 'inventory' | 'reviews' | 'users' | 'report' | 'returns';
type MenuItem = { id: AdminTab; label: string; icon: React.ComponentProps<typeof Ionicons>['name']; allowed: boolean };

/** Hiển thị khu làm việc theo quyền hiện có, với điều hướng riêng cho cửa hàng và kho. */
export function AdminWorkspaceScreen({ initialTab = 'orders' }: { initialTab?: AdminTab }) {
  const { user, sessionLoading, navigate, hasStaffPermission } = useApp();
  const { width } = useWindowDimensions();
  const wide = width >= 860;
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [menuOpen, setMenuOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const panelScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  if (sessionLoading) return <View style={styles.guard}><StateCard kind="loading" title="Đang xác minh phiên quản trị" /></View>;
  if (!user) return <View style={styles.guard}><StateCard kind="error" title="Đăng nhập để quản trị cửa hàng"
    actionLabel="Đăng nhập" onAction={() => navigate({ name: 'auth', mode: 'login' })} /></View>;
  if (user.role === 'CUSTOMER') return <View style={styles.guard}><StateCard kind="error" title="Tài khoản của bạn không có quyền quản trị"
    actionLabel="Về cửa hàng" onAction={() => navigate({ name: 'catalog' })} /></View>;

  const admin = user.role === 'ADMIN';
  const realAdmin = admin && !fashionApi.isMockMode();
  const groups: Array<{ label: string; items: MenuItem[] }> = [
    { label: 'Vận hành', items: [
      { id: 'report', label: 'Tổng quan', icon: 'grid-outline', allowed: realAdmin },
      { id: 'orders', label: 'Đơn hàng', icon: 'receipt-outline', allowed: admin || hasStaffPermission('orders.read') },
      { id: 'returns', label: 'Đổi trả', icon: 'swap-horizontal-outline', allowed: realAdmin },
    ] },
    { label: 'Hàng hóa', items: [
      { id: 'catalog', label: 'Sản phẩm & danh mục', icon: 'shirt-outline', allowed: admin || hasStaffPermission('catalog.content.edit') },
      { id: 'inventory', label: 'Tồn kho', icon: 'cube-outline', allowed: admin || hasStaffPermission('inventory.adjust') },
    ] },
    { label: 'Khách hàng', items: [
      { id: 'users', label: 'Tài khoản', icon: 'people-outline', allowed: admin },
      { id: 'reviews', label: 'Đánh giá', icon: 'star-outline', allowed: admin },
    ] },
  ];
  const allowed = groups.flatMap(({ items }) => items.filter((item) => item.allowed));
  const selected = allowed.find(({ id }) => id === activeTab) ?? allowed[0];
  const tab = selected?.id;

  /** Chuyển mục quản trị và thu menu trên màn hình hẹp. */
  const openTab = (id: AdminTab) => {
    setActiveTab(id);
    setMenuOpen(false);
  };

  return <View style={[styles.shell, wide && styles.wide]}>
    <View style={[styles.sidebar, wide && styles.sidebarWide]}>
      <View style={styles.brandRow}>
        <View style={styles.logo}><Ionicons name="leaf-outline" size={22} color="#153f31" /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.brand}>SỞI Fashion</Text>
          <Text style={styles.inverseMuted}>Quản trị cửa hàng</Text>
        </View>
        {!wide ? <Pressable accessibilityRole="button" accessibilityLabel={menuOpen ? 'Đóng menu quản trị' : 'Mở menu quản trị'}
          accessibilityState={{ expanded: menuOpen }} onPress={() => setMenuOpen(!menuOpen)} style={styles.menuButton}>
          <Ionicons name={menuOpen ? 'close' : 'menu'} size={23} color="#fff" />
        </Pressable> : null}
      </View>
      {wide || menuOpen ? <ScrollView style={wide ? { flex: 1 } : { maxHeight: 440 }} contentContainerStyle={styles.menu}>
        {groups.map(({ label, items }) => {
          const visible = items.filter(({ allowed }) => allowed);
          if (!visible.length) return null;
          return <View key={label} style={styles.group}>
            <Text style={styles.groupLabel}>{label}</Text>
            {visible.map(({ id, label: title, icon }) => <Pressable key={id} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ selected: tab === id }}
              onPress={() => { if (id === 'catalog') setCatalogQuery(''); openTab(id); }}
              style={[styles.navRow, tab === id && styles.navActive]}>
              <Ionicons name={icon} size={19} color={tab === id ? '#123a2d' : '#bcd0c8'} />
              <Text style={[styles.navText, tab === id && styles.navTextActive]}>{title}</Text>
              {tab === id ? <Ionicons name="chevron-forward" size={15} color="#123a2d" /> : null}
            </Pressable>)}
          </View>;
        })}
        <Pressable accessibilityRole="button" onPress={() => navigate({ name: 'catalog' })} style={styles.navRow}>
          <Ionicons name="storefront-outline" color="#bcd0c8" size={19} /><Text style={styles.navText}>Xem cửa hàng</Text>
        </Pressable>
      </ScrollView> : null}
    </View>
    <View style={styles.main}>
      <View style={styles.topbar}>
        <Text accessibilityRole="header" style={styles.pageTitle}>{selected?.label ?? 'Quản trị'}</Text>
        <EditorialButton label="Hồ sơ" compact variant="secondary" onPress={() => navigate({ name: 'profile' })} />
      </View>
      <ScrollView ref={panelScroll} key={tab} style={{ flex: 1 }} contentContainerStyle={styles.content}>
        {!tab ? <StateCard kind="empty" title="Tài khoản chưa được cấp mục quản trị" /> : null}
        {tab === 'orders' ? <AdminOrdersPanel /> : null}
        {tab === 'catalog' ? <AdminCatalogPanel initialQuery={catalogQuery} onNavigatePanel={() => panelScroll.current?.scrollTo({ y: 0, animated: false })} /> : null}
        {tab === 'inventory' ? <AdminInventoryPanel /> : null}
        {tab === 'reviews' ? <AdminReviewsPanel /> : null}
        {tab === 'users' ? <AdminUsersPanel /> : null}
        {tab === 'returns' ? <AdminReturnsPanel /> : null}
        {tab === 'report' ? <AdminSalesPanel onOrders={() => openTab('orders')} onInventory={() => openTab('inventory')}
          onReturns={() => openTab('returns')} onProducts={(name) => { setCatalogQuery(name.slice(0, 100)); openTab('catalog'); }} /> : null}
      </ScrollView>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  guard: { flex: 1, padding: spacing.xl, justifyContent: 'center', width: '100%', alignSelf: 'center', maxWidth: 680 },
  shell: { flex: 1, width: '100%', backgroundColor: '#f3f6f5' },
  wide: { flexDirection: 'row' },
  sidebar: { backgroundColor: '#12362d' },
  sidebarWide: { width: 242, paddingBottom: spacing.md },
  brandRow: { padding: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  logo: { width: 38, height: 38, borderRadius: 11, backgroundColor: '#c6ecd6', justifyContent: 'center', alignItems: 'center' },
  brand: { color: '#fff', fontSize: 17, fontWeight: '800' },
  inverseMuted: { color: '#b7d1c6', fontSize: 12, marginTop: 2 },
  menuButton: { padding: spacing.sm },
  menu: { padding: spacing.md, gap: spacing.lg },
  group: { gap: 4 },
  groupLabel: { marginHorizontal: spacing.sm, marginBottom: 3, color: '#b7d1c6', fontSize: 12, fontWeight: '600' },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 43, paddingHorizontal: spacing.sm, borderRadius: radius.xs },
  navActive: { backgroundColor: '#ddf3e6' },
  navText: { flex: 1, color: '#eef7f3', fontSize: 14, fontWeight: '600' },
  navTextActive: { color: '#123a2d', fontWeight: '800' },
  main: { flex: 1, minWidth: 0 },
  topbar: { backgroundColor: colors.surface, paddingHorizontal: spacing.lg, minHeight: 60, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm, borderBottomWidth: 1, borderColor: colors.border },
  pageTitle: { color: colors.ink, fontSize: 19, fontWeight: '800', flexShrink: 1 },
  content: { padding: spacing.lg, maxWidth: 1440, width: '100%', alignSelf: 'center', paddingBottom: spacing.xxl },
});
