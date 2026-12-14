import { Feather } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { AddressMapPicker, type SelectedMapPoint } from '../../components/AddressMapPicker';
import { FadeSlideIn } from '../../components/Motion';
import {
  EditorialButton,
  FieldInput,
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { breakpoints, colors, iconSize, radius, shadows, spacing, typography } from '../../theme/tokens';
import { Address, ApiClientError, EntityId } from '../../types/api';

/** Authenticated user profile screen supporting getMe and logout (M1-09). */
export function ProfileScreen(): React.ReactElement {
  const { user, navigate, logout, handleApiError } = useApp();
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="empty"
          title="Bạn chưa đăng nhập"
          message="Đăng nhập để quản lý hồ sơ, sổ địa chỉ và lịch sử đơn hàng."
          actionLabel="Đi tới đăng nhập"
          onAction={() => navigate({ name: 'auth', mode: 'login' })}
        />
      </View>
    );
  }

  /** Sign out current session via API and return to public catalog. */
  const handleLogout = async () => {
    setLoggingOut(true);
    setError(null);
    try {
      await logout();
    } catch (err) {
      setError(handleApiError(err));
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <FadeSlideIn distance={14}>
        <View style={[styles.card, shadows.card]}>
          <View style={styles.rowBetween}>
            <Text style={styles.title}>Hồ sơ tài khoản</Text>
            <StatusBadge label={user.role} tone={user.role === 'CUSTOMER' ? 'success' : 'accent'} />
          </View>
          <View style={styles.infoGrid}>
            <Text style={styles.metaLabel}>ID tài khoản</Text>
            <Text style={styles.metaValue}>#{user.id}</Text>
            <Text style={styles.metaLabel}>Email</Text>
            <Text style={styles.metaValue}>{user.email}</Text>
            <Text style={styles.metaLabel}>Trạng thái</Text>
            <StatusBadge label={user.status} tone={user.status === 'ACTIVE' ? 'success' : 'danger'} />
            {user.role === 'STAFF' && user.permissions ? (
              <>
                <Text style={styles.metaLabel}>Quyền Staff MVP B</Text>
                <Text style={styles.metaValue}>
                  {user.permissions.join(', ') || 'Chưa cấp quyền'}
                </Text>
              </>
            ) : null}
          </View>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={styles.actionsCol}>
            {user.role === 'CUSTOMER' ? (
              <>
                <EditorialButton
                  label="Sổ địa chỉ giao hàng"
                  variant="secondary"
                  onPress={() => navigate({ name: 'addresses' })}
                />
                <EditorialButton
                  label="Đơn hàng của tôi"
                  variant="secondary"
                  onPress={() => navigate({ name: 'orders' })}
                />
              </>
            ) : (
              <EditorialButton
                label="Mở khu vực quản trị"
                onPress={() => navigate({ name: 'admin', tab: 'orders' })}
              />
            )}
            <EditorialButton
              label="Đăng xuất"
              variant="danger"
              loading={loggingOut}
              onPress={() => void handleLogout()}
            />
          </View>
        </View>
      </FadeSlideIn>
    </ScrollView>
  );
}

/** Customer address book screen supporting listAddresses, createAddress, and updateAddress. */
export function AddressesScreen(): React.ReactElement {
  const { user, navigate, goBack, handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isTwoCol = width >= 640;
  const isCompact = width < breakpoints.mobile;

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<EntityId | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [province, setProvince] = useState('');
  const [ward, setWard] = useState('');
  const [addressText, setAddressText] = useState('');
  const [mapPoint, setMapPoint] = useState<SelectedMapPoint | null>(null);
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  /** Load Customer's owned addresses from API. */
  const fetchAddresses = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fashionApi.listAddresses();
      setAddresses(list);
      if (list.length === 0) {
        setShowForm(true);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 403) {
        if (err.code === 'INVALID_ORIGIN') {
          setLoadError(
            `Truy cập bị từ chối (403 INVALID_ORIGIN): Origin Web hiện tại chưa khớp AUTH_WEB_ORIGIN trên backend. [${err.requestId}]`,
          );
        } else {
          setLoadError(
            `Không có quyền truy cập sổ địa chỉ (403 ${err.code}): Chỉ tài khoản Khách hàng sở hữu mới được đọc địa chỉ. [${err.requestId}]`,
          );
        }
      } else {
        setLoadError(handleApiError(err, 'Không thể tải danh sách địa chỉ.'));
      }
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER') {
      void fetchAddresses();
    } else {
      setLoading(false);
    }
  }, [fetchAddresses, user]);

  /** Open form pre-filled to edit an existing address or blank to create a new one. */
  const openEditor = (addr?: Address) => {
    setSaveError(null);
    setMapPoint(null);
    if (addr) {
      setEditingId(addr.id);
      setName(addr.name);
      setPhone(addr.phone);
      const parts = addr.addressText.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 3) {
        setProvince(parts[parts.length - 1]);
        setWard(parts[parts.length - 2]);
        setAddressText(parts.slice(0, -2).join(', '));
      } else {
        setProvince('');
        setWard('');
        setAddressText(addr.addressText);
      }
      setIsDefault(addr.isDefault);
    } else {
      setEditingId(null);
      setName('');
      setPhone('');
      setProvince('');
      setWard('');
      setAddressText('');
      setIsDefault(addresses.length === 0);
    }
    setShowForm(true);
  };

  /** Submit new or updated address while preserving user inputs if save fails. */
  const handleSave = async () => {
    setSaveError(null);
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const fullAddress = [addressText.trim(), ward.trim(), province.trim()]
      .filter(Boolean)
      .join(', ');

    if (!trimmedName || !trimmedPhone || !addressText.trim()) {
      setSaveError('Vui lòng nhập đầy đủ tên người nhận, số điện thoại và địa chỉ chi tiết.');
      return;
    }
    if (!/^[0-9+\-\s]{9,15}$/.test(trimmedPhone)) {
      setSaveError('Số điện thoại chưa hợp lệ (cần từ 9–15 chữ số).');
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await fashionApi.updateAddress(editingId, {
          name: trimmedName,
          phone: trimmedPhone,
          addressText: fullAddress,
          isDefault,
        });
        showToast('success', 'Đã cập nhật địa chỉ giao hàng.');
      } else {
        await fashionApi.createAddress({
          name: trimmedName,
          phone: trimmedPhone,
          addressText: fullAddress,
          isDefault,
        });
        showToast('success', 'Đã thêm địa chỉ giao hàng mới.');
      }
      setShowForm(false);
      await fetchAddresses();
    } catch (err) {
      setSaveError(handleApiError(err, 'Không thể lưu địa chỉ.'));
    } finally {
      setSaving(false);
    }
  };

  if (!user || user.role !== 'CUSTOMER') {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="error"
          title="Cần tài khoản Customer"
          message="Vui lòng đăng nhập bằng tài khoản Khách hàng để quản lý địa chỉ."
          actionLabel="Đăng nhập"
          onAction={() => navigate({ name: 'auth', mode: 'login' })}
        />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.rowBetween}>
        <EditorialButton
          label="Quay lại"
          variant="secondary"
          size="sm"
          icon={<Feather name="arrow-left" size={iconSize.xs} color={colors.ink} />}
          onPress={goBack}
        />
        <EditorialButton
          label={isCompact ? 'Thêm mới' : 'Thêm địa chỉ mới'}
          size="sm"
          icon={<Feather name="plus" size={iconSize.xs} color="#FFFFFF" />}
          onPress={() => openEditor()}
        />
      </View>

      <Text style={styles.title}>Địa chỉ giao hàng</Text>

      {loading ? (
        <StateCard kind="loading" title="Đang tải sổ địa chỉ..." />
      ) : loadError ? (
        <StateCard
          kind="error"
          title="Lỗi tải danh sách địa chỉ"
          message={loadError}
          actionLabel="Thử lại"
          onAction={() => void fetchAddresses()}
        />
      ) : addresses.length === 0 && !showForm ? (
        <StateCard
          kind="empty"
          title="Chưa có địa chỉ nào"
          message="Thêm địa chỉ nhận hàng để tiến hành đặt hàng COD."
          actionLabel="Thêm địa chỉ"
          onAction={() => openEditor()}
        />
      ) : (
        <View style={styles.list}>
          {addresses.map((addr, idx) => (
            <FadeSlideIn key={addr.id} delay={idx * 45} distance={10}>
              <View style={[styles.addressCard, shadows.soft]}>
                <View style={styles.rowBetween}>
                  <Text style={styles.addrName}>{addr.name}</Text>
                  {addr.isDefault ? <StatusBadge label="Mặc định" tone="accent" /> : null}
                </View>
                <Text style={styles.addrPhone}>{addr.phone}</Text>
                <Text style={styles.addrText}>{addr.addressText}</Text>
                <View style={styles.addrActions}>
                  <EditorialButton
                    label="Chỉnh sửa"
                    variant="secondary"
                    compact
                    onPress={() => openEditor(addr)}
                  />
                  {!addr.isDefault ? (
                    <EditorialButton
                      label="Đặt làm mặc định"
                      variant="ghost"
                      compact
                      onPress={async () => {
                        try {
                          await fashionApi.updateAddress(addr.id, { isDefault: true });
                          await fetchAddresses();
                        } catch (err) {
                          showToast('error', handleApiError(err));
                        }
                      }}
                    />
                  ) : null}
                </View>
              </View>
            </FadeSlideIn>
          ))}
        </View>
      )}

      {showForm ? (
        <FadeSlideIn distance={12}>
          <View style={[styles.card, isCompact && styles.cardMobile, shadows.card]}>
            <Text style={styles.formHeading}>
              {editingId ? 'Cập nhật địa chỉ' : 'Thêm địa chỉ nhận hàng'}
            </Text>
            {saveError ? <Text style={styles.errorText}>{saveError}</Text> : null}

            <View style={isTwoCol ? styles.twoColRow : undefined}>
              <View style={isTwoCol ? styles.colHalf : undefined}>
                <FieldInput
                  label="Tên người nhận *"
                  placeholder="Nguyễn Văn A"
                  value={name}
                  onChangeText={setName}
                />
              </View>
              <View style={isTwoCol ? styles.colHalf : undefined}>
                <FieldInput
                  label="Số điện thoại *"
                  placeholder="0901234567"
                  value={phone}
                  onChangeText={setPhone}
                  keyboardType="phone-pad"
                />
              </View>
            </View>

            <View style={isTwoCol ? styles.twoColRow : undefined}>
              <View style={isTwoCol ? styles.colHalf : undefined}>
                <FieldInput
                  label="Tỉnh / Thành phố"
                  placeholder="TP. Hồ Chí Minh"
                  value={province}
                  onChangeText={setProvince}
                />
              </View>
              <View style={isTwoCol ? styles.colHalf : undefined}>
                <FieldInput
                  label="Phường / Xã"
                  placeholder="Phường Bến Nghé"
                  value={ward}
                  onChangeText={setWard}
                />
              </View>
            </View>

            <AddressMapPicker selectedPoint={mapPoint} onSelectPoint={setMapPoint} />

            <FieldInput
              label="Địa chỉ chi tiết *"
              placeholder="Số nhà, tên đường, tòa nhà..."
              value={addressText}
              onChangeText={setAddressText}
              multiline
            />
            <Pressable
              onPress={() => setIsDefault((v) => !v)}
              style={styles.checkboxRow}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isDefault }}
            >
              <View style={[styles.checkboxBox, isDefault && styles.checkboxChecked]}>
                {isDefault ? <Feather name="check" size={13} color="#FFFFFF" /> : null}
              </View>
              <Text style={styles.checkboxLabel}>Đặt làm địa chỉ giao hàng mặc định</Text>
            </Pressable>
            <View style={styles.addrActions}>
              <EditorialButton
                label="Lưu địa chỉ"
                size="md"
                maxWidth={200}
                loading={saving}
                onPress={() => void handleSave()}
              />
              {addresses.length > 0 ? (
                <EditorialButton
                  label="Hủy"
                  variant="secondary"
                  size="md"
                  maxWidth={120}
                  disabled={saving}
                  onPress={() => setShowForm(false)}
                />
              ) : null}
            </View>
          </View>
        </FadeSlideIn>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.canvas },
  pagePad: { padding: spacing.lg, maxWidth: 720, width: '100%', alignSelf: 'center' },
  content: {
    padding: spacing.lg,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
    gap: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.md,
  },
  cardMobile: {
    padding: spacing.lg,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  colHalf: {
    flex: 1,
    minWidth: 0,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: { fontFamily: typography.serif, fontSize: 25, color: colors.ink },
  formHeading: { fontFamily: typography.serif, fontSize: 19, color: colors.ink },
  infoGrid: { gap: spacing.xs },
  metaLabel: { fontFamily: typography.sans, fontSize: 12, color: colors.muted, marginTop: 6 },
  metaValue: { fontFamily: typography.sans, fontSize: 15, color: colors.ink, fontWeight: '500' },
  actionsCol: { gap: spacing.sm, marginTop: spacing.sm },
  errorText: { fontFamily: typography.sans, fontSize: 13, color: colors.danger },
  list: { gap: spacing.md },
  addressCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  addrName: { fontFamily: typography.sans, fontSize: 15, fontWeight: '700', color: colors.ink },
  addrPhone: { fontFamily: typography.mono, fontSize: 13, color: colors.muted },
  addrText: { fontFamily: typography.sans, fontSize: 14, lineHeight: 20, color: colors.ink },
  addrActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: 6,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkboxLabel: { fontFamily: typography.sans, fontSize: 13, color: colors.ink },
});
