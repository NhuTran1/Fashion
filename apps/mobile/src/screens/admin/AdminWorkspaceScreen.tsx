import { Feather } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { FadeSlideIn } from '../../components/Motion';
import { StateCard, StatusBadge } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import {
  breakpoints,
  colors,
  iconSize,
  radius,
  shadows,
  spacing,
  typography,
  webTransition,
} from '../../theme/tokens';
import { AdminCategoriesPanel } from './AdminCategoriesPanel';
import { AdminProductsPanel } from './AdminProductsPanel';
import {
  AdminInventoryPanel,
  AdminOrdersPanel,
  AdminReviewsPanel,
  AdminUsersPanel,
} from './AdminOperationsPanels';

export type AdminTab = 'orders' | 'categories' | 'products' | 'inventory' | 'reviews' | 'users';
type FeatherIconName = React.ComponentProps<typeof Feather>['name'];

interface SidebarItem {
  id: AdminTab;
  label: string;
  icon: FeatherIconName;
  allowed: boolean;
}

interface SidebarGroup {
  title: string;
  items: SidebarItem[];
}

function normalizeInitialTab(tab?: string): AdminTab {
  if (tab === 'catalog') return 'products';
  if (
    tab === 'orders' ||
    tab === 'categories' ||
    tab === 'products' ||
    tab === 'inventory' ||
    tab === 'reviews' ||
    tab === 'users'
  ) {
    return tab;
  }
  return 'orders';
}

/**
 * Khu vực quản trị Admin & Staff:
 * - Desktop: Sidebar phân nhóm cố định + vùng nội dung maxWidth chuẩn.
 * - Mobile/Tablet: Header gọn + Drawer điều hướng không tràn ngang.
 */
export function AdminWorkspaceScreen({
  initialTab = 'orders',
}: {
  initialTab?: string;
}): React.ReactElement {
  const { user, sessionLoading, navigate, hasStaffPermission } = useApp();
  const { width } = useWindowDimensions();
  const [activeTab, setActiveTab] = useState<AdminTab>(() => normalizeInitialTab(initialTab));
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(normalizeInitialTab(initialTab));
    }
  }, [initialTab]);

  if (sessionLoading) {
    return (
      <View style={styles.guardWrap}>
        <StateCard kind="loading" title="Đang xác minh phiên và quyền quản trị..." />
      </View>
    );
  }

  if (!user) {
    return (
      <View style={styles.guardWrap}>
        <StateCard
          kind="error"
          title="401 — Yêu cầu đăng nhập quản trị"
          message="Truy cập khu vực Admin/Staff cần xác thực phiên trước khi tải dữ liệu."
          actionLabel="Đi tới đăng nhập"
          onAction={() => navigate({ name: 'auth', mode: 'login' })}
        />
      </View>
    );
  }

  if (user.role === 'CUSTOMER') {
    return (
      <View style={styles.guardWrap}>
        <StateCard
          kind="error"
          title="403 FORBIDDEN — Không có quyền truy cập"
          message="Tài khoản Khách hàng không được phép mở khu vực quản trị. Dữ liệu nội bộ được bảo vệ ở máy chủ."
          actionLabel="Quay về cửa hàng Customer"
          onAction={() => navigate({ name: 'catalog' })}
        />
      </View>
    );
  }

  const canEditCatalog = user.role === 'ADMIN' || hasStaffPermission('catalog.content.edit');

  const groups: SidebarGroup[] = [
    {
      title: 'QUẢN LÝ BÁN HÀNG',
      items: [
        {
          id: 'orders',
          label: 'Đơn hàng & COD',
          icon: 'shopping-bag',
          allowed: user.role === 'ADMIN' || hasStaffPermission('orders.read'),
        },
      ],
    },
    {
      title: 'QUẢN LÝ SẢN PHẨM',
      items: [
        {
          id: 'categories',
          label: 'Danh mục',
          icon: 'folder',
          allowed: canEditCatalog,
        },
        {
          id: 'products',
          label: 'Sản phẩm',
          icon: 'package',
          allowed: canEditCatalog,
        },
        {
          id: 'inventory',
          label: 'Tồn kho SKU',
          icon: 'layers',
          allowed: user.role === 'ADMIN' || hasStaffPermission('inventory.adjust'),
        },
      ],
    },
    {
      title: 'QUẢN TRỊ',
      items: [
        {
          id: 'reviews',
          label: 'Kiểm duyệt đánh giá',
          icon: 'message-square',
          allowed: user.role === 'ADMIN',
        },
        {
          id: 'users',
          label: 'Tài khoản & RBAC',
          icon: 'users',
          allowed: user.role === 'ADMIN',
        },
      ],
    },
  ];

  const allItems = groups.flatMap((g) => g.items);
  const currentItem = allItems.find((item) => item.id === activeTab) ?? allItems[0];
  const isWide = width >= breakpoints.desktop;

  const renderSidebarContent = (onPicked?: () => void) => (
    <View style={styles.sidebarInner}>
      <View style={styles.sidebarBrand}>
        <View style={styles.sidebarTitleRow}>
          <Text style={styles.sidebarTitle}>Quản trị cửa hàng</Text>
          <StatusBadge
            label={user.role === 'ADMIN' ? 'ADMIN' : 'STAFF'}
            tone={user.role === 'ADMIN' ? 'accent' : 'warning'}
          />
        </View>
        <Text style={styles.sidebarEmail} numberOfLines={1}>
          {user.email}
        </Text>
      </View>

      <View style={styles.groupList}>
        {groups.map((group) => (
          <View key={group.title} style={styles.groupBlock}>
            <Text style={styles.groupHeading}>{group.title}</Text>
            <View style={styles.groupItems}>
              {group.items.map((item) => {
                const active = activeTab === item.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      setActiveTab(item.id);
                      onPicked?.();
                    }}
                    style={[
                      styles.navItem,
                      webTransition,
                      active && styles.navItemActive,
                      !item.allowed && styles.navItemMuted,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                  >
                    <Feather
                      name={item.icon}
                      size={iconSize.sm}
                      color={active ? colors.accent : colors.muted}
                    />
                    <Text
                      style={[styles.navText, active && styles.navTextActive]}
                      numberOfLines={1}
                    >
                      {item.label}
                    </Text>
                    {!item.allowed ? <Text style={styles.lockTag}>403</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}

        <View style={styles.groupBlock}>
          <Text style={styles.groupHeading}>ĐIỀU HƯỚNG KHÁC</Text>
          <Pressable
            onPress={() => {
              onPicked?.();
              navigate({ name: 'catalog' });
            }}
            style={[styles.navItem, webTransition]}
            accessibilityRole="button"
            accessibilityLabel="Xem cửa hàng"
          >
            <Feather name="external-link" size={iconSize.sm} color={colors.muted} />
            <Text style={styles.navText}>Xem cửa hàng</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.shell, isWide && styles.shellWide]}>
      {isWide ? (
        <View style={[styles.sidebarDesktop, shadows.soft]}>
          <ScrollView showsVerticalScrollIndicator={false}>{renderSidebarContent()}</ScrollView>
        </View>
      ) : (
        <View style={[styles.mobileTopBar, shadows.soft]}>
          <Pressable
            onPress={() => setDrawerOpen(true)}
            style={styles.mobileMenuBtn}
            accessibilityRole="button"
            accessibilityLabel="Mở menu quản trị"
          >
            <Feather name="menu" size={iconSize.md} color={colors.ink} />
          </Pressable>
          <View style={styles.mobileTopInfo}>
            <Text style={styles.mobileTopTitle} numberOfLines={1}>
              {currentItem.label}
            </Text>
          </View>
          <StatusBadge
            label={user.role === 'ADMIN' ? 'ADMIN' : 'STAFF'}
            tone={user.role === 'ADMIN' ? 'accent' : 'warning'}
          />
        </View>
      )}

      {/* Mobile/Tablet Sidebar Drawer */}
      {!isWide ? (
        <Modal
          visible={drawerOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setDrawerOpen(false)}
        >
          <View style={styles.drawerOverlay}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setDrawerOpen(false)} />
            <View style={[styles.drawerPanel, shadows.lifted]}>
              <View style={styles.drawerCloseRow}>
                <Text style={styles.drawerCaption}>Menu quản trị</Text>
                <Pressable
                  onPress={() => setDrawerOpen(false)}
                  style={styles.drawerCloseBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Đóng menu quản trị"
                >
                  <Feather name="x" size={iconSize.md} color={colors.ink} />
                </Pressable>
              </View>
              <ScrollView showsVerticalScrollIndicator={false}>
                {renderSidebarContent(() => setDrawerOpen(false))}
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}

      <ScrollView
        style={styles.main}
        contentContainerStyle={[styles.mainContent, !isWide && styles.mainContentMobile]}
      >
        <View style={styles.mainInner}>
          <FadeSlideIn key={activeTab} distance={8} duration={200}>
            {activeTab === 'orders' ? <AdminOrdersPanel /> : null}
            {activeTab === 'categories' ? <AdminCategoriesPanel /> : null}
            {activeTab === 'products' ? <AdminProductsPanel /> : null}
            {activeTab === 'inventory' ? <AdminInventoryPanel /> : null}
            {activeTab === 'reviews' ? <AdminReviewsPanel /> : null}
            {activeTab === 'users' ? <AdminUsersPanel /> : null}
          </FadeSlideIn>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  guardWrap: {
    flex: 1,
    padding: spacing.lg,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
    justifyContent: 'center',
  },
  shell: {
    flex: 1,
    backgroundColor: colors.canvas,
    width: '100%',
    minHeight: 0,
  },
  shellWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  sidebarDesktop: {
    width: 248,
    flexShrink: 0,
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
    padding: spacing.lg,
  },
  sidebarInner: {
    gap: spacing.lg,
  },
  sidebarBrand: {
    gap: 4,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sidebarTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  sidebarTitle: {
    fontFamily: typography.serif,
    fontSize: 17,
    fontWeight: '800',
    color: colors.ink,
  },
  sidebarEmail: {
    fontFamily: typography.sans,
    fontSize: 12,
    color: colors.muted,
  },
  groupList: {
    gap: spacing.lg,
  },
  groupBlock: {
    gap: 6,
  },
  groupHeading: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: colors.muted,
    paddingHorizontal: spacing.sm,
  },
  groupItems: {
    gap: 3,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    borderRadius: radius.sm,
  },
  navItemActive: {
    backgroundColor: colors.accentSoft,
  },
  navItemMuted: {
    opacity: 0.6,
  },
  navText: {
    flex: 1,
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  navTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  lockTag: {
    fontFamily: typography.mono,
    fontSize: 10,
    color: colors.danger,
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.xs,
  },
  mobileTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  mobileMenuBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mobileTopInfo: {
    flex: 1,
    minWidth: 0,
  },
  mobileTopTitle: {
    fontFamily: typography.sans,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  drawerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.45)',
    flexDirection: 'row',
  },
  drawerPanel: {
    width: '82%',
    maxWidth: 300,
    height: '100%',
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
    padding: spacing.lg,
  },
  drawerCloseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  drawerCaption: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
  },
  drawerCloseBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSoft,
  },
  main: {
    flex: 1,
    minHeight: 0,
  },
  mainContent: {
    padding: spacing.xl,
    paddingBottom: spacing.xxxl,
  },
  mainContentMobile: {
    padding: spacing.md,
    paddingBottom: spacing.xxxl,
  },
  mainInner: {
    width: '100%',
    maxWidth: 1180,
    alignSelf: 'center',
  },
});
