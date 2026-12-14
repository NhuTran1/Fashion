import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { DeliveryMap } from '../../components/DeliveryMap';
import { FadeSlideIn } from '../../components/Motion';
import {
  EditorialButton,
  FieldInput,
  StateCard,
  StatusBadge,
} from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, shadows, spacing, typography } from '../../theme/tokens';
import { Address, AddressParts, DeliveryPoint, EntityId, StoreLocation } from '../../types/api';
import { getRoleLabel } from '../../utils/format';
import { deliveryDistanceKm, formatDistance } from '../../utils/delivery';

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
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, styles.profilePage]}>
      <Text style={styles.title}>Hồ sơ tài khoản</Text>
      <View style={styles.profileGrid}>
        <View style={[styles.card, styles.profileIdentity, shadows.card]}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{user.email.charAt(0).toLocaleUpperCase('vi')}</Text></View>
          <Text style={styles.profileEmail}>{user.email}</Text>
          <View style={styles.profileBadges}>
            <StatusBadge label={getRoleLabel(user.role)} tone="accent" />
            <StatusBadge label={user.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã khóa'}
              tone={user.status === 'ACTIVE' ? 'success' : 'danger'} />
          </View>
          {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
          <View style={{ alignSelf: 'flex-start' }}>
            <EditorialButton label="Đăng xuất" variant="secondary" compact loading={loggingOut} onPress={() => void handleLogout()} />
          </View>
        </View>
        <View style={[styles.card, styles.profileLinks, shadows.card]}>
          <Text style={styles.formHeading}>{user.role === 'CUSTOMER' ? 'Mua sắm và giao hàng' : 'Công cụ quản trị'}</Text>
          {(user.role === 'CUSTOMER' ? ([
            { label: 'Đơn hàng của tôi', hint: 'Theo dõi giao hàng, mua lại và đổi trả', route: { name: 'orders' } },
            { label: 'Sổ địa chỉ giao hàng', hint: 'Chọn hoặc chỉnh địa chỉ nhận hàng', route: { name: 'addresses' } },
            ...(!fashionApi.isMockMode() ? [{ label: 'Sản phẩm yêu thích', hint: 'Xem lại các món đã lưu', route: { name: 'wishlist' as const } }] : []),
            { label: 'Thông báo', hint: 'Xem cập nhật đơn hàng gần đây', route: { name: 'notifications' } },
          ] as const) : [
            { label: 'Mở khu vực quản trị', hint: 'Theo dõi và xử lý đơn hàng', route: { name: 'admin', tab: 'orders' } } as const,
          ]).map(({ label, hint, route }) => (
            <Pressable key={label} accessibilityRole="button" accessibilityLabel={label}
              onPress={() => navigate(route)} style={({ pressed }) => [styles.profileLink, pressed && { backgroundColor: colors.accentSoft }]}>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={styles.metaValue}>{label}</Text>
                <Text style={styles.profileHint}>{hint}</Text>
              </View>
              <Text style={styles.profileChevron}>›</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

/** Customer address book screen supporting listAddresses, createAddress, and updateAddress. */
export function AddressesScreen(): React.ReactElement {
  const { user, navigate, goBack, handleApiError, showToast } = useApp();

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<EntityId | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [addressText, setAddressText] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<EntityId>();
  const [removing, setRemoving] = useState(false);
  const [parts, setParts] = useState<AddressParts>({ street: '', ward: '', province: '' });
  const [point, setPoint] = useState<DeliveryPoint>();
  const [origin, setOrigin] = useState<StoreLocation>();
  const [showMap, setShowMap] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapError, setMapError] = useState('');
  const live = !fashionApi.isMockMode();
  const hasMap = Platform.OS === 'web' && live;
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
      setLoadError(handleApiError(err, 'Không thể tải danh sách địa chỉ.'));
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
    setPoint(addr?.deliveryPoint);
    setParts(addr?.addressParts ?? { street: '', ward: '', province: '' });
    setShowMap(false);
    setMapError('');
    if (addr) {
      setEditingId(addr.id);
      setName(addr.name);
      setPhone(addr.phone);
      setAddressText(addr.addressText);
      setIsDefault(addr.isDefault);
    } else {
      setEditingId(null);
      setName('');
      setPhone('');
      setAddressText('');
      setIsDefault(addresses.length === 0);
    }
    setShowForm(true);
  };

  /** Submit new or updated address while preserving user inputs if save fails. */
  const handleSave = async () => {
    setSaveError(null);
    const structured = Object.values(parts).some((value) => value.trim());
    if (structured && Object.values(parts).some((value) => !value.trim())) {
      setSaveError('Nhập đủ số nhà/đường, phường/xã và tỉnh/thành.');
      return;
    }
    const text = structured ? [parts.street, parts.ward, parts.province].map((value) => value.trim()).join(', ') : addressText.trim();
    const location = live ? {
      ...(hasMap ? { deliveryPoint: point ?? null } : {}),
      addressParts: structured ? parts : null,
    } : {};
    if (!name.trim() || !phone.trim() || !text) {
      setSaveError('Vui lòng nhập đầy đủ tên người nhận, số điện thoại và địa chỉ.');
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await fashionApi.updateAddress(editingId, {
          name: name.trim(),
          phone: phone.trim(),
          addressText: text,
          ...location,
          isDefault,
        });
        showToast('success', 'Đã cập nhật địa chỉ giao hàng.');
      } else {
        await fashionApi.createAddress({
          name: name.trim(),
          phone: phone.trim(),
          addressText: text,
          ...location,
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

  /** Mở bản đồ theo yêu cầu để trình duyệt chỉ tải ô bản đồ khi cần. */
  const openMap = async () => {
    if (showMap) { setShowMap(false); return; }
    setMapError('');
    try {
      setOrigin(origin ?? await fashionApi.getStoreLocation());
      setShowMap(true);
    } catch {
      setMapError('Chưa tải được bản đồ. Bạn vẫn có thể lưu địa chỉ bằng chữ.');
    }
  };

  const locate = () => {
    if (!navigator.geolocation) {
      setMapError('Trình duyệt chưa hỗ trợ vị trí. Bạn có thể chấm điểm trên bản đồ.');
      return;
    }
    setLocating(true);
    setMapError('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setPoint({ latitude: coords.latitude, longitude: coords.longitude });
      setLocating(false);
    }, () => {
      setMapError('Chưa lấy được vị trí. Hãy cấp quyền hoặc chọn điểm bằng tay.');
      setLocating(false);
    }, { timeout: 8000 });
  };

  const openDirections = async (target: DeliveryPoint) => {
    try {
      const from = origin ?? await fashionApi.getStoreLocation();
      const route = new URL('https://www.google.com/maps/dir/');
      route.searchParams.set('api', '1');
      route.searchParams.set('origin', `${from.latitude},${from.longitude}`);
      route.searchParams.set('destination', `${target.latitude},${target.longitude}`);
      await Linking.openURL(route.toString());
    } catch {
      showToast('error', 'Chưa mở được chỉ đường.');
    }
  };

  if (!user || user.role !== 'CUSTOMER') {
    return (
      <View style={styles.pagePad}>
        <StateCard
          kind="error"
          title="Bạn cần tài khoản khách hàng"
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
        <EditorialButton label="Quay lại" variant="secondary" compact onPress={goBack} />
        <EditorialButton label="Thêm địa chỉ mới" compact onPress={() => openEditor()} />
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
                {addr.distanceKm !== undefined ? <Text style={styles.addrText}>Cách điểm gửi khoảng {formatDistance(addr.distanceKm)} theo đường chim bay</Text> : null}
                {addr.deliveryPoint ? <EditorialButton label="Xem đường đi trên bản đồ" compact variant="ghost"
                  onPress={() => void openDirections(addr.deliveryPoint!)} /> : null}
                <View style={styles.addrActions}>
                  <EditorialButton
                    label="Chỉnh sửa"
                    variant="secondary"
                    compact
                    onPress={() => openEditor(addr)}
                  />
                  {!fashionApi.isMockMode() ? (
                    <>
                      <EditorialButton label={confirmRemove === addr.id ? 'Xác nhận xóa' : 'Xóa địa chỉ'}
                        variant="danger" compact disabled={removing} onPress={async () => {
                          if (confirmRemove !== addr.id) { setConfirmRemove(addr.id); return; }
                          setRemoving(true);
                          try {
                            await fashionApi.removeAddress(addr.id);
                            setConfirmRemove(undefined);
                            if (editingId === addr.id) setShowForm(false);
                            await fetchAddresses();
                          } catch (err) {
                            showToast('error', handleApiError(err, 'Không xóa được địa chỉ.'));
                          } finally { setRemoving(false); }
                        }} />
                      {confirmRemove === addr.id ? <EditorialButton label="Giữ địa chỉ" compact variant="ghost"
                        disabled={removing} onPress={() => setConfirmRemove(undefined)} /> : null}
                    </>
                  ) : null}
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
          <View style={[styles.card, shadows.card]}>
            <Text style={styles.formHeading}>
              {editingId ? 'Cập nhật địa chỉ' : 'Thêm địa chỉ nhận hàng'}
            </Text>
            {saveError ? <Text style={styles.errorText}>{saveError}</Text> : null}
            <FieldInput label="Tên người nhận" value={name} onChangeText={setName} />
            <FieldInput
              label="Số điện thoại"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
            />
            {live ? <>
              <FieldInput label="Số nhà, đường" value={parts.street} maxLength={220}
                onChangeText={(street) => setParts({ ...parts, street })} />
              <FieldInput label="Phường / xã" value={parts.ward} maxLength={100}
                onChangeText={(ward) => setParts({ ...parts, ward })} />
              <FieldInput label="Tỉnh / thành" value={parts.province} maxLength={100}
                onChangeText={(province) => setParts({ ...parts, province })} />
            </> : null}
            {hasMap ? <>
              <EditorialButton label={showMap ? 'Thu gọn bản đồ' : 'Chọn điểm giao trên bản đồ'}
                compact variant="secondary" onPress={() => void openMap()} />
              {showMap && origin ? <>
                <Text style={styles.addrText}>Chạm vào bản đồ để ghim cổng hoặc điểm nhận hàng.</Text>
                <DeliveryMap origin={origin} value={point} onSelect={setPoint} />
                <EditorialButton label="Dùng vị trí của tôi" variant="ghost" compact loading={locating} onPress={locate} />
                {point ? <>
                  <Text style={styles.addrText}>Cách {origin.label.toLocaleLowerCase('vi')} khoảng {formatDistance(deliveryDistanceKm(origin, point))} theo đường chim bay</Text>
                  <EditorialButton label="Bỏ ghim" variant="ghost" compact onPress={() => setPoint(undefined)} />
                </> : null}
              </> : null}
              {point && !showMap ? <Text style={styles.addrText}>Đã ghim điểm giao.</Text> : null}
              {mapError ? <Text style={styles.errorText}>{mapError}</Text> : null}
            </> : null}
            <FieldInput
              label="Địa chỉ chi tiết"
              value={Object.values(parts).some(Boolean)
                ? [parts.street, parts.ward, parts.province].filter(Boolean).join(', ')
                : addressText}
              editable={!Object.values(parts).some(Boolean)}
              onChangeText={setAddressText}
              multiline
            />
            <Pressable onPress={() => setIsDefault((v) => !v)} style={styles.checkboxRow}>
              <View style={[styles.checkboxBox, isDefault && styles.checkboxChecked]} />
              <Text style={styles.checkboxLabel}>Đặt làm địa chỉ giao hàng mặc định</Text>
            </Pressable>
            <View style={styles.addrActions}>
              <EditorialButton
                label="Lưu địa chỉ"
                loading={saving}
                onPress={() => void handleSave()}
              />
              {addresses.length > 0 ? (
                <EditorialButton
                  label="Hủy"
                  variant="secondary"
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
  profilePage: { maxWidth: 1030 },
  profileGrid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.md },
  profileIdentity: { flexGrow: 1, flexBasis: 285, padding: spacing.lg },
  profileLinks: { flexGrow: 2, flexBasis: 385, padding: spacing.lg, gap: spacing.sm },
  avatar: { width: 52, height: 52, backgroundColor: colors.accentSoft, borderRadius: 26,
    alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.accentDark, fontSize: 22, fontWeight: '800' },
  profileEmail: { fontSize: 18, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  profileBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  profileLink: { paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, minHeight: 54,
    flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: colors.border },
  profileHint: { color: colors.muted, fontSize: 13 },
  profileChevron: { color: colors.accent, fontSize: 23, marginLeft: spacing.sm },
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
  },
  checkboxChecked: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkboxLabel: { fontFamily: typography.sans, fontSize: 13, color: colors.ink },
});
