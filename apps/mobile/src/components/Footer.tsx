import { Feather } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SITE_FOOTER_CONFIG } from '../config/siteFooter';
import { useApp } from '../state/AppContext';
import { breakpoints, colors, iconSize, radius, spacing, typography, webTransition } from '../theme/tokens';

/**
 * Footer chuyên nghiệp cho các trang public của SỞI Fashion.
 * Desktop hiển thị dạng lưới 3 cột gọn; Mobile xếp dọc tối giản.
 */
export function Footer(): React.ReactElement {
  const { navigate } = useApp();
  const { width } = useWindowDimensions();
  const isCompact = width < breakpoints.tablet;

  return (
    <View style={[styles.footerRoot, isCompact && styles.footerRootMobile]}>
      <View style={[styles.footerInner, isCompact && styles.footerInnerMobile]}>
        {/* Cột 1: Thương hiệu & giới thiệu ngắn */}
        <View style={[styles.colBrand, isCompact && styles.colFull]}>
          <View style={styles.brandRow}>
            <View style={styles.brandMark}>
              <View style={styles.brandLeaf} />
            </View>
            <View>
              <Text style={styles.brandTitle}>
                <Text style={{ color: colors.accent }}>SỞI </Text>
                <Text style={{ color: colors.amber }}>Fashion</Text>
              </Text>
              <Text style={styles.brandTagline}>{SITE_FOOTER_CONFIG.brandTagline}</Text>
            </View>
          </View>
          <Text style={styles.description}>{SITE_FOOTER_CONFIG.description}</Text>
        </View>

        {/* Cột 2: Liên kết điều hướng chính */}
        <View style={[styles.colLinks, isCompact && styles.colFull]}>
          <Text style={styles.colHeading}>Khám phá</Text>
          <View style={[styles.linkList, isCompact && styles.linkListMobile]}>
            <FooterLink
              icon="home"
              label="Trang chủ"
              onPress={() => navigate({ name: 'catalog', view: 'home' })}
            />
            <FooterLink
              icon="grid"
              label="Sản phẩm"
              onPress={() => navigate({ name: 'catalog', view: 'products' })}
            />
            <FooterLink
              icon="camera"
              label="Thử đồ AI"
              onPress={() => navigate({ name: 'tryon' })}
            />
          </View>
        </View>

        {/* Cột 3: Thông tin nhóm phát triển 2026 */}
        <View style={[styles.colTeam, isCompact && styles.colFull]}>
          <Text style={styles.colHeading}>Nhóm phát triển</Text>
          <Text style={styles.teamName}>{SITE_FOOTER_CONFIG.teamName}</Text>
          <Text style={styles.teamNote}>{SITE_FOOTER_CONFIG.teamNote}</Text>
        </View>
      </View>

      <View style={styles.bottomBar}>
        <Text style={styles.copyright}>
          © {SITE_FOOTER_CONFIG.copyrightYear} {SITE_FOOTER_CONFIG.brandName}.
        </Text>
      </View>
    </View>
  );
}

function FooterLink({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Feather>['name'];
  label: string;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.linkBtn, webTransition]}
      accessibilityRole="link"
      accessibilityLabel={label}
    >
      <Feather name={icon} size={iconSize.xs} color={colors.accent} />
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  footerRoot: {
    marginTop: spacing.xxl,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
    paddingHorizontal: spacing.xl,
  },
  footerRootMobile: {
    marginTop: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
    paddingHorizontal: spacing.md,
  },
  footerInner: {
    width: '100%',
    maxWidth: 1366,
    alignSelf: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.xl,
    paddingBottom: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  footerInnerMobile: {
    flexDirection: 'column',
    gap: spacing.lg,
  },
  colBrand: {
    flex: 1.4,
    minWidth: 220,
    gap: spacing.sm,
  },
  colLinks: {
    flex: 1,
    minWidth: 160,
    gap: spacing.sm,
  },
  colTeam: {
    flex: 1,
    minWidth: 200,
    gap: 6,
  },
  colFull: {
    width: '100%',
    minWidth: 0,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  brandMark: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 2.5,
    borderColor: colors.amber,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  brandLeaf: {
    width: 13,
    height: 13,
    borderTopLeftRadius: 7,
    borderBottomRightRadius: 7,
    backgroundColor: colors.accent,
  },
  brandTitle: {
    fontFamily: typography.serif,
    fontSize: 18,
    fontWeight: '800',
  },
  brandTagline: {
    fontFamily: typography.sans,
    fontSize: 11,
    color: colors.muted,
    fontWeight: '600',
  },
  description: {
    fontFamily: typography.sans,
    fontSize: 13,
    lineHeight: 20,
    color: colors.muted,
    maxWidth: 360,
  },
  colHeading: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  linkList: {
    gap: 6,
  },
  linkListMobile: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: radius.xs,
    alignSelf: 'flex-start',
  },
  linkText: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  teamName: {
    fontFamily: typography.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  teamNote: {
    fontFamily: typography.sans,
    fontSize: 12,
    color: colors.muted,
    lineHeight: 18,
  },
  bottomBar: {
    width: '100%',
    maxWidth: 1366,
    alignSelf: 'center',
    paddingTop: spacing.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  copyright: {
    fontFamily: typography.sans,
    fontSize: 12,
    color: colors.muted,
  },
});
