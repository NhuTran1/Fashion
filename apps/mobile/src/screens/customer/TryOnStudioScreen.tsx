import { tryOnStatusMessage } from '../../utils/tryon-readiness';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { fashionApi } from '../../api/client';
import { EditorialButton, GarmentArtwork, StatusBadge } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, resolveColorSwatch, shadows, spacing, typography } from '../../theme/tokens';
import {
  EntityId,
  Product,
  TryOnAspectRatio,
  TryOnConfig,
  TryOnGarmentType,
  TryOnJob,
  TryOnTempUpload,
  UploadFileInput,
  Variant,
} from '../../types/api';
import { findProductImageForColor } from '../../utils/product-images';
import { formatVnd } from '../../utils/format';

interface SelectedPhoto {
  previewUri: string;
  uploadFile: UploadFileInput;
}

/** Infer default VTON garment region from product name. */
function inferGarmentType(name: string): TryOnGarmentType {
  const lower = name.toLowerCase();
  if (lower.includes('áo dài') || lower.includes('đầm') || lower.includes('nguyên bộ')) {
    return 'full_body';
  }
  if (lower.includes('quần') || lower.includes('denim') || lower.includes('jean')) {
    return 'lower_body';
  }
  return 'upper_body';
}

/** Phòng thử đồ dùng chung cho web và ứng dụng Expo. */
export function TryOnStudioScreen({
  initialProductId,
  initialColor,
}: {
  initialProductId?: EntityId;
  initialColor?: string;
}): React.ReactElement {
  const { user, goBack, navigate, refreshCart, handleApiError, showToast } = useApp();
  const { width } = useWindowDimensions();
  const isWide = width >= 960;

  const [darkMode, setDarkMode] = useState(false);
  const [config, setConfig] = useState<TryOnConfig | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<EntityId | undefined>(
    initialProductId,
  );
  const [selectedColor, setSelectedColor] = useState<string>(initialColor ?? '');
  const [selectedSize, setSelectedSize] = useState<string>('');
  const [garmentType, setGarmentType] = useState<TryOnGarmentType>('upper_body');

  const [personPhoto, setPersonPhoto] = useState<SelectedPhoto | null>(null);
  const personUpload = useRef<TryOnTempUpload | null>(null);
  const mounted = useRef(true);
  const [deleting, setDeleting] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<TryOnAspectRatio>('3:4');
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [addingCart, setAddingCart] = useState(false);
  const [job, setJob] = useState<TryOnJob | null>(null);
  const [resultUris, setResultUris] = useState<string[]>([]);
  const [comparison, setComparison] = useState(50);
  const [comparisonWidth, setComparisonWidth] = useState(0);
  const trackWidth = useRef(0);
  const [errorText, setErrorText] = useState<string | null>(null);

  const palette = darkMode
    ? {
        bg: '#111513',
        surface: '#19201C',
        surfaceSoft: '#222A25',
        border: '#2E3A33',
        ink: '#F2F5F3',
        muted: '#A1B0A6',
        accent: '#34C77B',
        accentSoft: '#193526',
      }
    : {
        bg: colors.canvas,
        surface: colors.surface,
        surfaceSoft: colors.surfaceSoft,
        border: colors.border,
        ink: colors.ink,
        muted: colors.muted,
        accent: colors.accent,
        accentSoft: colors.accentSoft,
      };

  const stopWebCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopWebCamera();
    };
  }, [stopWebCamera]);

  useEffect(() => () => {
    if (personPhoto?.previewUri.startsWith('blob:')) URL.revokeObjectURL(personPhoto.previewUri);
  }, [personPhoto]);

  useEffect(() => () => {
    resultUris.filter((uri) => uri.startsWith('blob:')).forEach((uri) => URL.revokeObjectURL(uri));
  }, [resultUris]);

  const refreshTryOnStatus = () => {
    void fashionApi.getTryOnConfig().then(setConfig).catch(() => setConfig(null));
  };

  useEffect(() => {
    refreshTryOnStatus();
    void fashionApi
      .listProducts({ page: 1, pageSize: 20 })
      .then(async (res) => {
        const includesInitial = res.items.some((p) => p.id === initialProductId);
        const items = initialProductId && !includesInitial
          ? [await fashionApi.getProduct(initialProductId), ...res.items]
          : res.items;
        if (!mounted.current) return;
        setProducts(items);
        const chosen =
          items.find((p) => p.id === initialProductId) ?? items[0];
        if (chosen) {
          setSelectedProductId(chosen.id);
          setGarmentType(inferGarmentType(chosen.name));
          const firstVar =
            (initialColor
              ? chosen.variants.find((v) => v.color === initialColor && v.stockQuantity > 0)
              : undefined) ??
            chosen.variants.find((v) => v.stockQuantity > 0) ??
            chosen.variants[0];
          if (firstVar) {
            setSelectedColor(firstVar.color);
            setSelectedSize(firstVar.size);
          }
        }
      })
      .catch(() => setErrorText('Không tải được sản phẩm để thử đồ.'));
  }, [initialColor, initialProductId]);

  const activeProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? products[0],
    [products, selectedProductId],
  );

  const activeVariant: Variant | undefined = useMemo(() => {
    if (!activeProduct) return undefined;
    return (
      activeProduct.variants.find(
        (v) => v.size === selectedSize && v.color === selectedColor,
      ) ??
      activeProduct.variants.find((v) => v.color === selectedColor) ??
      activeProduct.variants[0]
    );
  }, [activeProduct, selectedColor, selectedSize]);

  const matchedGarmentImg = useMemo(() => {
    if (!activeProduct) return undefined;
    const colors = new Set(activeProduct.variants.map((variant) => variant.color.trim().toLocaleLowerCase('vi')));
    return findProductImageForColor(activeProduct.images, selectedColor)
      ?? (colors.size === 1 ? activeProduct.images[0] : undefined);
  }, [activeProduct, selectedColor]);

  const handleSelectProduct = (prod: Product) => {
    if (submitting) return;
    setSelectedProductId(prod.id);
    setGarmentType(inferGarmentType(prod.name));
    const v = prod.variants.find((item) => item.stockQuantity > 0) ?? prod.variants[0];
    if (v) {
      setSelectedColor(v.color);
      setSelectedSize(v.size);
    }
  };

  /** Xóa ảnh phía máy chủ trước khi thay ảnh trong phiên. */
  const replacePhoto = async (photo: SelectedPhoto | null) => {
    if (submitting || deleting) return;
    setDeleting(true);
    try {
      if (personUpload.current && Date.parse(personUpload.current.expiresAt) > Date.now()) {
        await fashionApi.deleteTryOnPerson(personUpload.current.key);
      }
      personUpload.current = null;
      setPersonPhoto(photo);
      setResultUris([]);
      setJob(null);
      setErrorText(null);
    } catch (err) {
      if (photo?.previewUri.startsWith('blob:')) URL.revokeObjectURL(photo.previewUri);
      setErrorText(handleApiError(err, 'Không thể xóa ảnh đã tải lên.'));
    } finally {
      setDeleting(false);
    }
  };

  /** Chọn ảnh JPEG hoặc PNG từ trình duyệt. */
  const applyWebFile = (file: File) => {
    if (submitting || deleting) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setErrorText('Hãy chọn ảnh JPEG hoặc PNG tối đa 5 MB.');
      return;
    }
    void replacePhoto({
      previewUri: URL.createObjectURL(file),
      uploadFile: { blob: file, fileName: file.name, mimeType: file.type },
    });
    stopWebCamera();
  };

  const handlePickFile = async () => {
    setCameraError(null);
    setErrorText(null);
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/jpeg,image/png';
      input.onchange = () => {
        const file = input.files?.[0];
        if (file) applyWebFile(file);
      };
      input.click();
      return;
    }

    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
      const asset = picked.assets?.[0];
      if (!asset) return;
      const mimeType = asset.mimeType ?? 'image/jpeg';
      if (!['image/jpeg', 'image/png'].includes(mimeType) || (asset.fileSize ?? 0) > 5 * 1024 * 1024) {
        setErrorText('Hãy chọn ảnh JPEG hoặc PNG tối đa 5 MB.');
        return;
      }
      await replacePhoto({
        previewUri: asset.uri,
        uploadFile: {
          uri: asset.uri,
          fileName: mimeType === 'image/png' ? 'person.png' : 'person.jpg',
          mimeType,
        },
      });
    } catch {
      setErrorText('Không mở được thư viện ảnh.');
    }
  };

  const handleOpenCamera = async () => {
    setCameraError(null);
    setErrorText(null);
    if (Platform.OS === 'web') {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Trình duyệt chưa hỗ trợ Camera API. Bạn có thể kéo thả hoặc chọn ảnh.');
        return;
      }
      try {
        stopWebCamera();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 768 }, height: { ideal: 1024 } },
          audio: false,
        });
        if (!mounted.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        setCameraActive(true);
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play();
          }
        });
      } catch {
        setCameraError('Không mở được webcam (chưa cấp quyền). Vui lòng kéo thả hoặc chọn ảnh.');
      }
      return;
    }

    try {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setCameraError('Vui lòng cấp quyền Camera để chụp ảnh thử đồ.');
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.9,
    });
    if (!picked.canceled && picked.assets[0]) {
      const a = picked.assets[0];
      await replacePhoto({
        previewUri: a.uri,
        uploadFile: {
          uri: a.uri,
          fileName: a.fileName || `camera-${Date.now()}.jpg`,
          mimeType: a.mimeType || 'image/jpeg',
        },
      });
    }
    } catch {
      setCameraError('Không mở được camera trên thiết bị.');
    }
  };

  const handleSnapWebCamera = async () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((out) => resolve(out), 'image/jpeg', 0.92),
    );
    if (!blob) return;
    await replacePhoto({
      previewUri: canvas.toDataURL('image/jpeg', 0.92),
      uploadFile: { blob, fileName: `camera-${Date.now()}.jpg`, mimeType: 'image/jpeg' },
    });
    stopWebCamera();
  };

  const handleGenerate = async () => {
    setErrorText(null);
    if (!user) {
      showToast('info', 'Vui lòng đăng nhập tài khoản để dùng Phòng Thử Đồ AI.');
      navigate({ name: 'auth', mode: 'login' });
      return;
    }
    if (!personPhoto) {
      setErrorText('Hãy tải ảnh chân dung hoặc chụp bằng camera.');
      return;
    }
    if (!activeProduct || !activeVariant) {
      setErrorText('Chưa chọn trang phục hợp lệ từ cửa hàng.');
      return;
    }
    if (!matchedGarmentImg) {
      setErrorText('Cửa hàng chưa có ảnh thử đồ cho màu này.');
      return;
    }
    if (!consentAccepted) {
      setErrorText('Cần đánh dấu đồng ý xử lý ảnh tạm thời trước khi gửi.');
      return;
    }

    setSubmitting(true);
    try {
      const liveConfig = await fashionApi.getTryOnConfig().catch(() => null);
      setConfig(liveConfig);
      if (!liveConfig?.enabled) {
        setErrorText('Dịch vụ thử đồ hiện chưa sẵn sàng. Vui lòng thử lại sau.');
        return;
      }
      setResultUris([]);
      setJob(null);
      if (!personUpload.current || Date.parse(personUpload.current.expiresAt) <= Date.now()) {
        personUpload.current = await fashionApi.uploadTryOnPerson(personPhoto.uploadFile, true);
      }
      if (!mounted.current) return;

      let current = await fashionApi.createTryOnJob({
        personImageKey: personUpload.current.key,
        productId: activeProduct.id,
        variantId: activeVariant.id,
        garmentType,
        aspectRatio,
      });
      setJob(current);

      while (
        mounted.current &&
        Date.now() < Date.parse(personUpload.current.expiresAt) &&
        (current.status === 'queued' || current.status === 'processing')
      ) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!mounted.current) return;
        current = await fashionApi.getTryOnJob(current.id);
        setJob(current);
      }

      if (current.status === 'completed' && current.resultUrls?.length) {
        const loaded = await Promise.all(
          current.resultUrls.map((url) => fashionApi.loadAuthorizedImageUri(url)),
        );
        setResultUris(loaded);
        setComparison(50);
        showToast('success', 'Đã tạo ảnh thử đồ.');
      } else {
        setErrorText(
          current.errorMessage || 'Không thể hoàn tất thử đồ AI lúc này.',
        );
      }
    } catch (err) {
      setErrorText(handleApiError(err, 'Không thể kết nối dịch vụ AI Studio.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadActive = () => {
    const uri = resultUris[0];
    if (!uri || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const link = document.createElement('a');
    link.href = uri;
    link.download = `soi-tryon-${job?.aspectRatio.replace(':', 'x') ?? '3x4'}.jpg`;
    link.click();
  };

  const handleAddVariantToCart = async () => {
    if (!activeProduct || !activeVariant) return;
    if (!user) {
      showToast('info', 'Đăng nhập tài khoản Khách hàng để thêm vào giỏ.');
      navigate({ name: 'auth', mode: 'login' });
      return;
    }
    if (user.role !== 'CUSTOMER') {
      showToast('info', 'Chỉ tài khoản Khách hàng mới sử dụng giỏ hàng.');
      return;
    }
    setAddingCart(true);
    try {
      await fashionApi.addCartItem({ variantId: activeVariant.id, quantity: 1 });
      await refreshCart();
      showToast(
        'success',
        `Đã thêm ${activeProduct.name} (${activeVariant.size}/${activeVariant.color}) vào giỏ.`,
      );
    } catch (err) {
      showToast('error', handleApiError(err));
    } finally {
      setAddingCart(false);
    }
  };

  const dropzoneWebProps = Platform.OS === 'web'
    ? {
        onDragOver: (event: DragEvent) => event.preventDefault(),
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          const file = event.dataTransfer?.files?.[0];
          if (file) applyWebFile(file);
        },
      }
    : {};

  const statusBadgeLabel = config?.enabled ? 'AI sẵn sàng' : 'AI chưa sẵn sàng';

  const colorList = useMemo(
    () =>
      activeProduct
        ? Array.from(new Set(activeProduct.variants.map((v) => v.color)))
        : [],
    [activeProduct],
  );
  const sizeList = useMemo(
    () =>
      activeProduct
        ? Array.from(new Set(activeProduct.variants.map((v) => v.size)))
        : [],
    [activeProduct],
  );

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
    >
      {/* Top Studio Bar with Light/Dark Toggle */}
      <View
        style={[
          styles.studioHeader,
          shadows.soft,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <View style={styles.headerLeft}>
          <EditorialButton label="‹ Quay lại" variant="secondary" compact onPress={goBack} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.pageTitle, { color: palette.ink }]}>
              Phòng Thử Đồ AI — SỞI Studio
            </Text>
            <Text style={[styles.pageSub, { color: palette.muted }]}>
              Xem thử trang phục từ cửa hàng trên ảnh của bạn.
            </Text>
          </View>
        </View>
        <View style={styles.headerRight}>
          {Platform.OS === 'web' ? (
            <EditorialButton
              label="Thử áo qua camera"
              variant="secondary"
              compact
              onPress={() => navigate({ name: 'live-tryon' })}
            />
          ) : null}
          <StatusBadge
            label={statusBadgeLabel}
            tone={config?.enabled ? 'success' : 'warning'}
          />
          <Pressable
            onPress={() => setDarkMode((d) => !d)}
            style={[
              styles.themeToggle,
              { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.themeToggleText, { color: palette.ink }]}>
              {darkMode ? '☀ Chế độ Sáng' : '☾ Chế độ Tối'}
            </Text>
          </Pressable>
        </View>
      </View>

      {!config?.enabled ? (
        <View style={styles.headerRight}>
          <Text style={{ color: palette.muted, flexShrink: 1 }}>{tryOnStatusMessage(config)}</Text>
          <EditorialButton label="Kiểm tra lại AI" compact variant="secondary" onPress={refreshTryOnStatus} />
        </View>
      ) : null}

      {/* Main Two-Column Parallel Studio Workspace */}
      <View style={[styles.columns, isWide && styles.columnsDesktop]}>
        {/* Ảnh đầu vào và tùy chọn thử đồ */}
        <View
          style={[
            styles.colPanel,
            isWide && styles.colHalf,
            shadows.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: palette.ink }]}>
            Thay Trang Phục Trực Tiếp
          </Text>


          <View style={styles.threeCardsRow}>

            <View
              {...(dropzoneWebProps as object)}
              style={[
                styles.uploadCard,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.cardBadge, { color: palette.accent }]}>Ảnh của bạn</Text>
              <View style={[styles.previewBox, { borderColor: palette.border }]}>
                {cameraActive && Platform.OS === 'web' ? (
                  <View style={styles.camWrap}>
                    {React.createElement('video', {
                      ref: videoRef,
                      autoPlay: true,
                      playsInline: true,
                      muted: true,
                      style: {
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        transform: 'scaleX(-1)',
                      },
                    })}
                    <Pressable onPress={() => void handleSnapWebCamera()} style={styles.shutterBtn}>
                      <View style={styles.shutterInner} />
                    </Pressable>
                  </View>
                ) : personPhoto ? (
                  <Image
                    source={{ uri: personPhoto.previewUri }}
                    style={styles.fullImg}
                    resizeMode="contain"
                  />
                ) : (
                  <Text style={[styles.dropHint, { color: palette.muted }]}>
                    Kéo thả ảnh hoặc bật Camera
                  </Text>
                )}
              </View>
              <View style={styles.cardActions}>
                <EditorialButton
                  label={cameraActive ? 'Đang mở Cam' : '📷 Camera'}
                  compact
                  disabled={submitting || deleting}
                  onPress={() => void handleOpenCamera()}
                  style={{ flex: 1 }}
                />
                <EditorialButton
                  label="Chọn ảnh"
                  variant="secondary"
                  compact
                  disabled={submitting || deleting}
                  onPress={() => void handlePickFile()}
                  style={{ flex: 1 }}
                />
              </View>
            </View>


            <View
              style={[
                styles.uploadCard,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.cardBadge, { color: palette.accent }]}>
                Trang phục đang thử
              </Text>
              <View style={[styles.previewBox, { borderColor: palette.border }]}>
                {activeProduct && matchedGarmentImg ? (
                  <GarmentArtwork
                    uri={matchedGarmentImg?.url}
                    altText={activeProduct.name}
                    height={176}
                    overrideToneHex={
                      selectedColor ? resolveColorSwatch(selectedColor) : undefined
                    }
                  />
                ) : (
                  <Text style={[styles.dropHint, { color: palette.muted }]}>{activeProduct ? 'Chưa có ảnh để thử màu này' : 'Chưa chọn sản phẩm'}</Text>
                )}
              </View>
              <Text style={[styles.garmentName, { color: palette.ink }]} numberOfLines={1}>
                {activeProduct?.name ?? 'Chọn sản phẩm'} · {selectedColor}
              </Text>
            </View>
          </View>

          {cameraError ? <Text style={styles.errText}>{cameraError}</Text> : null}

          {/* Quick Shop Garment Switcher + Color + Garment Region */}
          <Text style={[styles.fieldLabel, { color: palette.ink }]}>Đổi nhanh đồ của Shop:</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.chipRow}>
              {products.map((p) => {
                const active = p.id === activeProduct?.id;
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => handleSelectProduct(p)}
                    style={[
                      styles.pillChip,
                      {
                        borderColor: active ? palette.accent : palette.border,
                        backgroundColor: active ? palette.accentSoft : palette.surface,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: active ? palette.accent : palette.ink },
                      ]}
                      numberOfLines={1}
                    >
                      {p.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          <View style={styles.metaSplitRow}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: palette.ink }]}>Vùng thử & Màu</Text>
              <View style={styles.chipRow}>
                {(
                  [
                    { key: 'upper_body', label: 'Áo' },
                    { key: 'lower_body', label: 'Quần/Váy' },
                    { key: 'full_body', label: 'Nguyên bộ' },
                  ] as const
                ).map((t) => {
                  const active = garmentType === t.key;
                  return (
                    <Pressable
                      key={t.key}
                      onPress={() => setGarmentType(t.key)}
                      style={[
                        styles.pillChip,
                        {
                          borderColor: active ? palette.accent : palette.border,
                          backgroundColor: active ? palette.accentSoft : palette.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.pillText, { color: active ? palette.accent : palette.ink }]}>
                        {t.label}
                      </Text>
                    </Pressable>
                  );
                })}
                {colorList.map((clr) => {
                  const active = selectedColor === clr;
                  return (
                    <Pressable
                      key={clr}
                      onPress={() => setSelectedColor(clr)}
                      style={[
                        styles.pillChip,
                        {
                          borderColor: active ? palette.accent : palette.border,
                          backgroundColor: active ? palette.accentSoft : palette.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.pillText, { color: active ? palette.accent : palette.ink }]}>
                        {clr}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: palette.ink }]}>Tỷ lệ ảnh</Text>
              <View style={styles.chipRow}>
                {(['3:4', '9:16'] as const).map((ratio) => {
                  const active = aspectRatio === ratio;
                  return (
                    <Pressable
                      key={ratio}
                      onPress={() => setAspectRatio(ratio)}
                      style={[
                        styles.pillChip,
                        {
                          borderColor: active ? palette.accent : palette.border,
                          backgroundColor: active ? palette.accentSoft : palette.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.pillText, { color: active ? palette.accent : palette.ink }]}>
                        {ratio}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>

          <Text style={[styles.emptyBody, { color: palette.muted }]}>
            Chọn ảnh rõ nét, đủ sáng, chụp chính diện. Với quần, váy hoặc đồ liền thân, hãy dùng ảnh toàn thân.
          </Text>
          {personPhoto ? (
            <EditorialButton label="Xóa ảnh và kết quả" variant="ghost" compact
              disabled={submitting || deleting} onPress={() => void replacePhoto(null)} />
          ) : null}

          <Pressable
            onPress={() => setConsentAccepted((v) => !v)}
            style={styles.consentRow}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consentAccepted }}
          >
            <View
              style={[
                styles.checkbox,
                { borderColor: palette.border, backgroundColor: palette.surfaceSoft },
                consentAccepted && { backgroundColor: palette.accent, borderColor: palette.accent },
              ]}
            >
              {consentAccepted ? <Text style={styles.checkmark}>✓</Text> : null}
            </View>
            <Text style={[styles.consentText, { color: palette.muted }]}>
              Tôi đồng ý gửi ảnh tạm trong {config?.imageTtlMinutes ?? 30} phút để AI Try-On xử lý
              riêng tư và tự xóa sau khi hết hạn.
            </Text>
          </Pressable>

          {errorText ? (
            <View style={styles.errBox}>
              <Text style={styles.errText}>{errorText}</Text>
            </View>
          ) : null}

          <EditorialButton
            label={submitting ? (job?.status === 'queued' ? 'Đang chờ đến lượt' : 'Đang tạo ảnh thử đồ') : 'Thử đồ với AI'}
            disabled={deleting}
            loading={submitting}
            onPress={() => void handleGenerate()}
          />
        </View>

        {/* Kết quả, so sánh và thao tác với ảnh */}
        <View
          style={[
            styles.colPanel,
            isWide && styles.colHalf,
            shadows.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: palette.ink }]}>
            Kết quả thử đồ{job ? ` · ${job.aspectRatio}` : ''}
          </Text>

          {resultUris.length > 0 ? (
            <>
              <View
                onLayout={(event) => setComparisonWidth(event.nativeEvent.layout.width)}
                style={[
                  styles.mainResultStage,
                  {
                    backgroundColor: palette.surfaceSoft,
                    borderColor: palette.border,
                    overflow: 'hidden',
                    aspectRatio: job?.aspectRatio === '9:16' ? 9 / 16 : 3 / 4,
                  },
                ]}
              >
                <Image source={{ uri: resultUris[0] }} style={styles.fullImg} resizeMode="contain" />
                {personPhoto && comparisonWidth > 0 ? (
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, {
                    overflow: 'hidden',
                    width: comparisonWidth * comparison / 100,
                    borderRightWidth: comparison > 0 && comparison < 100 ? 2 : 0,
                    borderColor: '#fff',
                  }]}>
                    <Image source={{ uri: personPhoto.previewUri }} style={{ width: comparisonWidth, height: '100%' }} resizeMode="contain" />
                  </View>
                ) : null}
              </View>
              <View style={styles.cardActions}>
                <Text style={[styles.fieldLabel, { color: palette.ink }]}>Ảnh AI</Text>
                {Platform.OS === 'web' ? React.createElement('input', {
                  type: 'range', min: 0, max: 100, value: comparison,
                  'aria-label': 'So sánh ảnh gốc và ảnh thử đồ',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setComparison(Number(event.target.value)),
                  style: { flex: 1 },
                }) : (
                  <View accessible accessibilityRole="adjustable"
                    accessibilityLabel="So sánh ảnh gốc và ảnh thử đồ"
                    accessibilityValue={{ min: 0, now: comparison, max: 100 }}
                    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                    onAccessibilityAction={(event) => setComparison((value) => Math.max(0, Math.min(100,
                      value + (event.nativeEvent.actionName === 'increment' ? 10 : -10))))}
                    onStartShouldSetResponder={() => true}
                    onLayout={(event) => { trackWidth.current = event.nativeEvent.layout.width; }}
                    onResponderGrant={(event) => {
                      if (trackWidth.current) setComparison(Math.max(0, Math.min(100, Math.round(event.nativeEvent.locationX / trackWidth.current * 100))));
                    }}
                    onResponderMove={(event) => {
                      if (trackWidth.current) setComparison(Math.max(0, Math.min(100, Math.round(event.nativeEvent.locationX / trackWidth.current * 100))));
                    }}
                    style={{ flex: 1, minHeight: 32, justifyContent: 'center' }}>
                    <View pointerEvents="none" style={{ height: 5, backgroundColor: palette.border }}>
                      <View style={{ width: `${comparison}%`, height: 5, backgroundColor: palette.accent }} />
                    </View>
                  </View>
                )}
                <Text style={[styles.fieldLabel, { color: palette.ink }]}>Ảnh gốc</Text>
              </View>
              <Text style={[styles.emptyBody, { color: palette.muted }]}>
                {products.find((product) => product.id === job?.productId)?.name}
              </Text>
              <Text style={[styles.emptyBody, { color: palette.muted }]}>
                Hình ảnh AI chỉ minh họa kiểu dáng. Hãy dùng bảng size của sản phẩm để chọn cỡ.
              </Text>
              <View style={styles.cardActions}>
                {Platform.OS === 'web' ? (
                  <EditorialButton
                    label="Tải ảnh JPG"
                    variant="secondary"
                    compact
                    onPress={handleDownloadActive}
                    style={{ flex: 1 }}
                  />
                ) : null}
                <EditorialButton label="Xóa kết quả" compact variant="ghost"
                  disabled={deleting || submitting}
                  onPress={() => {
                    if (!job) return;
                    setDeleting(true);
                    void fashionApi.deleteTryOnJob(job.id).then(() => {
                      setResultUris([]);
                      setJob(null);
                    }).catch((err) => {
                      setErrorText(handleApiError(err, 'Không xóa được kết quả.'));
                    }).finally(() => setDeleting(false));
                  }} />
                <EditorialButton
                  label={
                    activeVariant
                      ? `Thêm vào giỏ · ${formatVnd(activeVariant.price)}`
                      : 'Thêm vào giỏ'
                  }
                  compact
                  loading={addingCart}
                  onPress={() => void handleAddVariantToCart()}
                  style={{ flex: 1 }}
                />
              </View>
            </>
          ) : (
            <View
              style={[
                styles.emptyResultBox,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.emptyTitle, { color: palette.ink }]}>
                {submitting ? 'Đang xử lý ảnh' : config?.enabled ? 'Chưa có ảnh thử đồ' : 'Dịch vụ AI chưa sẵn sàng'}
              </Text>
              {activeProduct && activeVariant ? (
                <View style={styles.quickSizeBox}>
                  <Text style={[styles.fieldLabel, { color: palette.ink }]}>
                    Chọn size đặt mua trực tiếp ({activeProduct.name}):
                  </Text>
                  <View style={styles.chipRow}>
                    {sizeList.map((sz) => (
                      <Pressable
                        key={sz}
                        onPress={() => setSelectedSize(sz)}
                        style={[
                          styles.pillChip,
                          {
                            borderColor: selectedSize === sz ? palette.accent : palette.border,
                            backgroundColor:
                              selectedSize === sz ? palette.accentSoft : palette.surface,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pillText,
                            { color: selectedSize === sz ? palette.accent : palette.ink },
                          ]}
                        >
                          {sz}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <EditorialButton
                    label={`Thêm vào giỏ ngay · ${formatVnd(activeVariant.price)}`}
                    variant="secondary"
                    loading={addingCart}
                    onPress={() => void handleAddVariantToCart()}
                  />
                </View>
              ) : null}
            </View>
          )}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    maxWidth: 1440,
    width: '100%',
    alignSelf: 'center',
    paddingBottom: spacing.xxxl,
  },
  studioHeader: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
    minWidth: 260,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  pageTitle: { fontFamily: typography.serif, fontSize: 20, fontWeight: '700' },
  pageSub: { fontFamily: typography.sans, fontSize: 12.5, marginTop: 2 },
  themeToggle: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  themeToggleText: { fontFamily: typography.sans, fontSize: 12, fontWeight: '600' },
  columns: { gap: spacing.lg },
  columnsDesktop: { flexDirection: 'row', alignItems: 'flex-start' },
  colPanel: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
  },
  colHalf: { flex: 1 },
  sectionTitle: { fontFamily: typography.serif, fontSize: 17, fontWeight: '700' },
  threeCardsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  uploadCard: {
    flex: 1,
    minWidth: 165,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  cardBadge: { fontFamily: typography.sans, fontSize: 11.5, fontWeight: '700' },
  previewBox: {
    height: 180,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  camWrap: { width: '100%', height: '100%', position: 'relative', alignItems: 'center' },
  shutterBtn: {
    position: 'absolute',
    bottom: 8,
    width: 42,
    height: 42,
    borderRadius: 99,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 30, height: 30, borderRadius: 99, backgroundColor: '#FFFFFF' },
  fullImg: { width: '100%', height: '100%' },
  dropHint: {
    fontFamily: typography.sans,
    fontSize: 11.5,
    textAlign: 'center',
    paddingHorizontal: spacing.sm,
  },
  cardActions: { flexDirection: 'row', gap: spacing.xs },
  garmentName: { fontFamily: typography.sans, fontSize: 12, fontWeight: '600' },
  fieldLabel: { fontFamily: typography.sans, fontSize: 12, fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  pillChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  pillText: { fontFamily: typography.sans, fontSize: 12, fontWeight: '600' },
  metaSplitRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkmark: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  consentText: { flex: 1, fontFamily: typography.sans, fontSize: 12, lineHeight: 18 },
  errBox: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  errText: { fontFamily: typography.sans, fontSize: 12.5, color: colors.danger },
  mainResultStage: {
    width: '100%',
    maxHeight: 460,
    alignSelf: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  emptyResultBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.xl,
    gap: spacing.md,
  },
  emptyTitle: { fontFamily: typography.serif, fontSize: 16, fontWeight: '700' },
  emptyBody: { fontFamily: typography.sans, fontSize: 13, lineHeight: 20 },
  quickSizeBox: { gap: spacing.sm, marginTop: spacing.xs },
});
