import { Feather } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  breakpoints,
  colors,
  iconSize,
  radius,
  shadows,
  spacing,
  typography,
  webFocusRing,
  webOutlineNone,
  webTransition,
} from '../theme/tokens';
import { EditorialButton } from './UiPrimitives';

/** Tiêu đề trang Admin chuẩn gồm breadcrumb, tiêu đề, mô tả ngắn và nhóm thao tác chính. */
export function AdminPageHeader({
  breadcrumb,
  title,
  subtitle,
  actions,
}: {
  breadcrumb?: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}): React.ReactElement {
  const { width } = useWindowDimensions();
  const isCompact = width < breakpoints.tablet;

  return (
    <View style={[styles.pageHeader, isCompact && styles.pageHeaderCompact]}>
      <View style={styles.pageHeaderCopy}>
        {breadcrumb ? <Text style={styles.breadcrumb}>{breadcrumb}</Text> : null}
        <Text style={[styles.pageTitle, isCompact && styles.pageTitleCompact]}>{title}</Text>
        {subtitle ? <Text style={styles.pageSubtitle}>{subtitle}</Text> : null}
      </View>
      {actions ? <View style={styles.pageActions}>{actions}</View> : null}
    </View>
  );
}

/** Thanh tìm kiếm & lọc dùng chung cho các màn hình Admin. */
export function AdminSearchInput({
  value,
  onChangeText,
  placeholder,
  onClear,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  onClear?: () => void;
}): React.ReactElement {
  const [focused, setFocused] = useState(false);

  return (
    <View
      style={[
        styles.searchBox,
        webTransition,
        focused && styles.searchBoxFocused,
        focused && webFocusRing,
      ]}
    >
      <Feather name="search" size={iconSize.sm} color={focused ? colors.accent : colors.muted} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={[styles.searchInput, webOutlineNone]}
        accessibilityLabel={placeholder}
      />
      {value ? (
        <Pressable
          onPress={() => {
            onChangeText('');
            onClear?.();
          }}
          style={styles.searchClear}
          accessibilityRole="button"
          accessibilityLabel="Xóa tìm kiếm"
        >
          <Feather name="x" size={iconSize.xs} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Hộp thoại xác nhận thao tác nguy hiểm (xóa, khóa tài khoản, hủy đơn). */
export function AdminConfirmModal({
  visible,
  title,
  message,
  targetLabel,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  message: string;
  targetLabel?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): React.ReactElement {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={loading ? undefined : onCancel} />
        <View style={[styles.confirmCard, shadows.lifted]}>
          <View style={styles.confirmHeader}>
            <View
              style={[
                styles.confirmIconWrap,
                tone === 'danger' ? styles.confirmIconDanger : styles.confirmIconPrimary,
              ]}
            >
              <Feather
                name={tone === 'danger' ? 'alert-triangle' : 'info'}
                size={iconSize.md}
                color={tone === 'danger' ? colors.danger : colors.accent}
              />
            </View>
            <Text style={styles.confirmTitle}>{title}</Text>
          </View>
          <Text style={styles.confirmMessage}>{message}</Text>
          {targetLabel ? (
            <View style={styles.confirmTargetBox}>
              <Text style={styles.confirmTargetText}>{targetLabel}</Text>
            </View>
          ) : null}
          <View style={styles.confirmActions}>
            <EditorialButton
              label={cancelLabel}
              variant="secondary"
              size="sm"
              disabled={loading}
              onPress={onCancel}
            />
            <EditorialButton
              label={confirmLabel}
              variant={tone === 'danger' ? 'danger' : 'primary'}
              size="sm"
              loading={loading}
              onPress={onConfirm}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export interface AdminMenuAction {
  key: string;
  label: string;
  icon: React.ComponentProps<typeof Feather>['name'];
  tone?: 'default' | 'danger';
  disabled?: boolean;
  onPress: () => void;
}

/** Menu hành động 3 chấm gọn nhẹ cho từng dòng bảng/card Admin. */
export function AdminActionMenu({
  actions,
  accessibilityLabel = 'Mở menu hành động',
}: {
  actions: AdminMenuAction[];
  accessibilityLabel?: string;
}): React.ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={[styles.menuTrigger, webTransition]}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
      >
        <Feather name="more-horizontal" size={iconSize.md} color={colors.ink} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={[styles.menuSheet, shadows.lifted]}>
            <View style={styles.menuSheetHeader}>
              <Text style={styles.menuSheetTitle}>Thao tác</Text>
              <Pressable
                onPress={() => setOpen(false)}
                style={styles.menuCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Đóng menu"
              >
                <Feather name="x" size={iconSize.sm} color={colors.muted} />
              </Pressable>
            </View>
            {actions.map((item) => (
              <Pressable
                key={item.key}
                disabled={item.disabled}
                onPress={() => {
                  setOpen(false);
                  item.onPress();
                }}
                style={[styles.menuRow, item.disabled && { opacity: 0.45 }]}
                accessibilityRole="button"
                accessibilityLabel={item.label}
              >
                <Feather
                  name={item.icon}
                  size={iconSize.sm}
                  color={item.tone === 'danger' ? colors.danger : colors.ink}
                />
                <Text
                  style={[
                    styles.menuRowText,
                    item.tone === 'danger' && { color: colors.danger },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </>
  );
}

/** Ô thống kê nhỏ gọn trên đầu màn hình Admin. */
export function AdminStatCard({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  tone?: 'neutral' | 'accent' | 'danger' | 'warning';
}): React.ReactElement {
  const toneColor =
    tone === 'danger'
      ? colors.danger
      : tone === 'warning'
        ? colors.warning
        : tone === 'accent'
          ? colors.accent
          : colors.ink;
  return (
    <View style={[styles.statCard, shadows.soft]}>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.statValue, { color: toneColor }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pageHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  pageHeaderCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  pageHeaderCopy: {
    flex: 1,
    minWidth: 220,
    gap: 2,
  },
  breadcrumb: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '600',
    color: colors.muted,
    marginBottom: 2,
  },
  pageTitle: {
    fontFamily: typography.serif,
    fontSize: 22,
    fontWeight: '800',
    color: colors.ink,
  },
  pageTitleCompact: {
    fontSize: 19,
  },
  pageSubtitle: {
    fontFamily: typography.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  pageActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  searchBox: {
    flex: 1,
    minWidth: 200,
    maxWidth: 380,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
  },
  searchBoxFocused: {
    borderColor: colors.accent,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontFamily: typography.sans,
    fontSize: 13,
    color: colors.ink,
    paddingVertical: 0,
  },
  searchClear: {
    width: 24,
    height: 24,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  confirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  confirmIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmIconDanger: { backgroundColor: colors.dangerSoft },
  confirmIconPrimary: { backgroundColor: colors.accentSoft },
  confirmTitle: {
    flex: 1,
    fontFamily: typography.sans,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  confirmMessage: {
    fontFamily: typography.sans,
    fontSize: 13,
    lineHeight: 20,
    color: colors.muted,
  },
  confirmTargetBox: {
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  confirmTargetText: {
    fontFamily: typography.mono,
    fontSize: 12,
    color: colors.ink,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  menuTrigger: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuSheet: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    gap: 2,
  },
  menuSheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    marginBottom: 4,
  },
  menuSheetTitle: {
    fontFamily: typography.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
  },
  menuCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 42,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.xs,
  },
  menuRowText: {
    fontFamily: typography.sans,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  statCard: {
    flex: 1,
    minWidth: 130,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 2,
  },
  statLabel: {
    fontFamily: typography.sans,
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
  },
  statValue: {
    fontFamily: typography.sans,
    fontSize: 20,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
});
