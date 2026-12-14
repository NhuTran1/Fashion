import React, { useEffect, useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ShopAssistantScreen } from '../screens/customer/ShopAssistantScreen';
import { useApp } from '../state/AppContext';
import { colors, radius, shadows, spacing, typography } from '../theme/tokens';

export function ShopChatDock({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const { user, showToast } = useApp();
  const { width, height } = useWindowDimensions();
  const compact = width < 768;
  const webTrigger = useRef<React.ComponentRef<typeof Pressable>>(null);

  useEffect(() => {
    if (!open || Platform.OS !== 'web') return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      requestAnimationFrame(() => webTrigger.current?.focus());
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open, setOpen]);

  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: compact ? 75 : 20 }]}>
      <View style={[
        styles.panel, shadows.lifted, {
          display: open ? 'flex' : 'none',
          width: Math.min(width - 24, 370), height: Math.min(540, Math.max(270, height - (compact ? 155 : 120))),
        },
      ]}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Trợ lý NS</Text>
            <Text style={styles.headerHint}>Tư vấn từ danh mục cửa hàng</Text>
          </View>
          <Pressable accessibilityLabel="Đóng khung chat" accessibilityRole="button" style={styles.close} onPress={() => setOpen(false)}>
            <Text style={styles.closeText}>×</Text>
          </Pressable>
        </View>
        <ShopAssistantScreen
          key={user?.id ?? 'guest'}
          onNavigate={() => setOpen(false)}
          onCatalogShown={(message) => {
            if (!compact) return;
            setOpen(false);
            showToast('info', message);
          }}
        />
      </View>
      <Pressable ref={webTrigger} accessibilityLabel={open ? 'Thu gọn tư vấn' : 'Mở chat tư vấn'}
        accessibilityRole="button" accessibilityState={{ expanded: open }} style={[styles.trigger, shadows.soft]}
        onPress={() => setOpen(!open)}>
        <Text style={styles.triggerText}>{open ? 'Thu gọn' : 'Chat tư vấn'}</Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  dock: { position: 'absolute', right: 12, zIndex: 50, elevation: 11, gap: spacing.xs, alignItems: 'flex-end' },
  panel: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.accent },
  title: { fontFamily: typography.sans, fontWeight: '700', fontSize: 16, color: colors.accentInk },
  headerHint: { color: colors.accentInk, opacity: 0.9, fontSize: 11 },
  close: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  closeText: { color: colors.accentInk, fontSize: 24 },
  trigger: { minHeight: 44, justifyContent: 'center', backgroundColor: colors.accent, borderRadius: radius.pill, paddingHorizontal: spacing.md },
  triggerText: { color: colors.accentInk, fontWeight: '700' },
});
