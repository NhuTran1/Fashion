import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { fashionApi } from '../../api/client';
import { TryOnProgress, useTryOnProgress } from '../../components/TryOnProgress';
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
  UploadFileInput,
  Variant,
} from '../../types/api';
import { catalogImageIndex, resolveCatalogVariant } from '../../utils/catalogSelection';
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
  if (lower.startsWith('áo ')) return 'upper_body';
  if (lower.includes('quần') || lower.includes('denim') || lower.includes('jean')) {
    return 'lower_body';
  }
  return 'upper_body';
}

/**
 * Interactive 2-column Virtual Try-On Studio supporting:
 * - Light / Dark Studio Theme toggle
 * - 3 independent visual boxes: Reference Person (Camera/Drag&Drop), Optional Background, Shop Garment
 * - Aspect Ratio selector (3:4 e-commerce or 9:16 reels), custom styling Prompt, consent check
 * - Honest Colab GPU connection state + 2-variant Before/After result viewer & direct Add-to-Cart CTA
 */
export function TryOnStudioScreen({
  initialProductId,
  initialVariantId,
  initialColor,
}: {
  initialProductId?: EntityId;
  initialVariantId?: EntityId;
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
  const [bgPhoto, setBgPhoto] = useState<SelectedPhoto | null>(null);
  const [aspectRatio, setAspectRatio] = useState<TryOnAspectRatio>('3:4');
  const [prompt, setPrompt] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [addingCart, setAddingCart] = useState(false);
  const [job, setJob] = useState<TryOnJob | null>(null);
  const [resultUris, setResultUris] = useState<string[]>([]);
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const [compareMode, setCompareMode] = useState<'after' | 'before'>('after');
  const [errorText, setErrorText] = useState<string | null>(null);
  const progress = useTryOnProgress(`studio-${config?.provider ?? 'default'}`, 70.5);
  const [sourceFrame, setSourceFrame] = useState<{ uri: string; ratio: number } | null>(null);
  const preserveSourceFrame = config?.provider === 'fashn-colab-dev';
  const sourceRatio = sourceFrame?.uri === personPhoto?.previewUri ? sourceFrame?.ratio : undefined;
  const resultRatio = (preserveSourceFrame && sourceRatio) || (aspectRatio === '9:16' ? 9 / 16 : 3 / 4);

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

  useEffect(() => () => stopWebCamera(), [stopWebCamera]);

  useEffect(() => {
    void fashionApi
      .getTryOnConfig()
      .then((cfg) => setConfig(cfg))
      .catch(() => setConfig(null));
    void fashionApi
      .listProducts({ page: 1, pageSize: 50 })
      .then(async (res) => {
        let items = res.items;
        let chosen = items.find((product) => product.id === initialProductId);
        if (!chosen && initialProductId) {
          chosen = await fashionApi.getProduct(initialProductId).catch(() => undefined);
          if (chosen) items = [chosen, ...items];
        }
        setProducts(items);
        chosen ??= items[0];
        if (chosen) {
          setSelectedProductId(chosen.id);
          setGarmentType(inferGarmentType(chosen.name));
          const firstVar =
            chosen.variants.find((v) => v.id === initialVariantId) ??
            (initialColor ? resolveCatalogVariant(chosen.variants, 'color', initialColor, '') : undefined) ??
            chosen.variants.find((v) => v.stockQuantity > 0) ??
            chosen.variants[0];
          if (firstVar) {
            setSelectedColor(firstVar.color);
            setSelectedSize(firstVar.size);
          }
        }
      })
      .catch(() => undefined);
  }, [initialColor, initialProductId, initialVariantId]);

  const activeProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? products[0],
    [products, selectedProductId],
  );

  const activeVariant: Variant | undefined = useMemo(() => {
    if (!activeProduct) return undefined;
    return activeProduct.variants.find((v) => v.size === selectedSize && v.color === selectedColor);
  }, [activeProduct, selectedColor, selectedSize]);

  const matchedGarmentImg = useMemo(() => {
    if (!activeProduct) return undefined;
    const asset = config?.flatLayVariants?.find((entry) => entry.productId === activeProduct.id
      && entry.variantId === activeVariant?.id);
    return activeProduct.images.find((img) => img.id === asset?.imageId)
      ?? activeProduct.images[catalogImageIndex(activeProduct.images, selectedColor)];
  }, [activeProduct, activeVariant?.id, config, selectedColor]);

  /** Đồng bộ cặp màu–size dùng để gửi job Try-On và thêm SKU vào giỏ. */
  function selectGarmentOption(key: 'size' | 'color', value: string) {
    const variant = resolveCatalogVariant(activeProduct?.variants ?? [], key, value,
      key === 'size' ? selectedColor : selectedSize);
    if (!variant) return;
    setSelectedColor(variant.color);
    setSelectedSize(variant.size);
  }

  const handleSelectProduct = (prod: Product) => {
    setSelectedProductId(prod.id);
    setGarmentType(inferGarmentType(prod.name));
    const v = prod.variants.find((item) => item.stockQuantity > 0) ?? prod.variants[0];
    if (v) {
      setSelectedColor(v.color);
      setSelectedSize(v.size);
    }
  };

  /** Load image file into state from Web File or Native picker asset. */
  const applyWebFile = (file: File, target: 'person' | 'bg') => {
    const previewUri = URL.createObjectURL(file);
    const photo: SelectedPhoto = {
      previewUri,
      uploadFile: {
        blob: file,
        fileName: file.name || `${target}.jpg`,
        mimeType: file.type || 'image/jpeg',
      },
    };
    if (target === 'person') {
      setPersonPhoto(photo);
      stopWebCamera();
    } else {
      setBgPhoto(photo);
    }
    setErrorText(null);
  };

  const handlePickFile = async (target: 'person' | 'bg') => {
    setCameraError(null);
    setErrorText(null);
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/jpeg,image/png';
      input.onchange = () => {
        const f = input.files?.[0];
        if (f) applyWebFile(f, target);
      };
      input.click();
      return;
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: target !== 'person' || !preserveSourceFrame,
      aspect: aspectRatio === '9:16' ? [9, 16] : [3, 4],
      quality: 0.9,
    });
    if (!picked.canceled && picked.assets[0]) {
      const a = picked.assets[0];
      const photo: SelectedPhoto = {
        previewUri: a.uri,
        uploadFile: {
          uri: a.uri,
          fileName: a.fileName || `${target}-${Date.now()}.jpg`,
          mimeType: a.mimeType || 'image/jpeg',
        },
      };
      if (target === 'person') setPersonPhoto(photo);
      else setBgPhoto(photo);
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

    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setCameraError('Vui lòng cấp quyền Camera để chụp ảnh thử đồ.');
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: !preserveSourceFrame,
      aspect: aspectRatio === '9:16' ? [9, 16] : [3, 4],
      quality: 0.9,
    });
    if (!picked.canceled && picked.assets[0]) {
      const a = picked.assets[0];
      setPersonPhoto({
        previewUri: a.uri,
        uploadFile: {
          uri: a.uri,
          fileName: a.fileName || `camera-${Date.now()}.jpg`,
          mimeType: a.mimeType || 'image/jpeg',
        },
      });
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
    setPersonPhoto({
      previewUri: canvas.toDataURL('image/jpeg', 0.92),
      uploadFile: { blob, fileName: `camera-${Date.now()}.jpg`, mimeType: 'image/jpeg' },
    });
    stopWebCamera();
  };

  const handleGenerate = async () => {
    setErrorText(null);
    if (fashionApi.isMockMode()) {
      setErrorText(
        'Đang ở Mock UI Mode (chưa nối Backend & Colab GPU). Vui lòng bật Live API + COLAB_VTON_URL để sinh ảnh AI thật.',
      );
      return;
    }
    if (!user) {
      showToast('info', 'Vui lòng đăng nhập tài khoản để dùng Phòng Thử Đồ AI.');
      navigate({ name: 'auth', mode: 'login' });
      return;
    }
    if (!personPhoto) {
      setErrorText('Vui lòng tải lên hoặc chụp ảnh nhân vật mẫu ở Ô 1 trước.');
      return;
    }
    if (!activeProduct || !activeVariant) {
      setErrorText('Chưa chọn trang phục hợp lệ từ cửa hàng.');
      return;
    }
    if (!consentAccepted) {
      setErrorText('Cần đánh dấu đồng ý xử lý ảnh tạm thời trước khi gửi.');
      return;
    }

    setSubmitting(true);
    progress.start();
    setJob(null);
    setResultUris([]);
    try {
      const personUp = await fashionApi.uploadTryOnPerson(personPhoto.uploadFile, true);
      const bgUp = bgPhoto
        ? await fashionApi.uploadTryOnBackground(bgPhoto.uploadFile)
        : undefined;

      let current = await fashionApi.createTryOnJob({
        personImageKey: personUp.key,
        backgroundImageKey: bgUp?.key,
        productId: activeProduct.id,
        variantId: activeVariant.id,
        garmentType,
        aspectRatio,
        prompt: prompt.trim() || undefined,
      });
      setJob(current);

      for (
        let i = 0;
        i < 240 && (current.status === 'queued' || current.status === 'processing');
        i += 1
      ) {
        await new Promise((r) => setTimeout(r, 1000));
        current = await fashionApi.getTryOnJob(current.id);
        setJob(current);
      }

      if (current.status === 'completed' && current.resultUrls?.length) {
        const loaded = await Promise.all(
          current.resultUrls.map((url) => fashionApi.loadAuthorizedImageUri(url)),
        );
        setResultUris(loaded);
        setActiveVariantIdx(0);
        setCompareMode('after');
        showToast('success', `AI Studio đã tạo ${loaded.length} ảnh thử đồ sắc nét.`);
      } else {
        progress.finish('failed');
        setErrorText(
          current.errorMessage || 'Không thể hoàn tất thử đồ AI lúc này.',
        );
      }
    } catch (err) {
      progress.finish('failed');
      setErrorText(handleApiError(err, 'Không thể kết nối dịch vụ AI Studio.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadActive = () => {
    const uri = resultUris[activeVariantIdx];
    if (!uri || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const link = document.createElement('a');
    link.href = uri;
    link.download = `soi-tryon-${aspectRatio.replace(':', 'x')}-v${activeVariantIdx + 1}.png`;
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

  const dropzoneWebProps = (target: 'person' | 'bg') =>
    Platform.OS === 'web'
      ? {
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            const f = e.dataTransfer?.files?.[0];
            if (f && (f.type === 'image/jpeg' || f.type === 'image/png')) {
              applyWebFile(f, target);
            }
          },
        }
      : {};

  const statusBadgeLabel = fashionApi.isMockMode()
    ? 'Mock UI (Chưa nối GPU)'
    : config?.provider === 'colab-gpu'
      ? 'Colab T4 GPU Live'
      : config?.enabled
        ? 'FastAPI Gateway'
        : 'TRYON_ENABLED=false';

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
              Thay trang phục trực tiếp từ sản phẩm shop (giữ nguyên khuôn mặt, dáng & da)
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
            tone={config?.provider === 'colab-gpu' ? 'success' : 'warning'}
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

      {/* Main Two-Column Parallel Studio Workspace */}
      <View style={[styles.columns, isWide && styles.columnsDesktop]}>
        {/* LEFT COLUMN: 3 Visual Reference Inputs + Prompt + Ratio */}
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

          {/* 3 Independent Visual Cards Grid */}
          <View style={styles.threeCardsRow}>
            {/* Box 1: Person Reference */}
            <View
              {...(dropzoneWebProps('person') as object)}
              style={[
                styles.uploadCard,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.cardBadge, { color: palette.accent }]}>Ô 1 · Nhân vật mẫu *</Text>
              <View style={[styles.previewBox, { borderColor: palette.border },
                preserveSourceFrame && sourceRatio ? { height: undefined, aspectRatio: sourceRatio } : null]}>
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
                    onLoad={({ nativeEvent: { source } }) => {
                      if (source.width > 0 && source.height > 0) {
                        setSourceFrame({ uri: personPhoto.previewUri, ratio: source.width / source.height });
                      }
                    }}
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
                  onPress={() => void handleOpenCamera()}
                  style={{ flex: 1 }}
                />
                <EditorialButton
                  label="Chọn ảnh"
                  variant="secondary"
                  compact
                  onPress={() => void handlePickFile('person')}
                  style={{ flex: 1 }}
                />
              </View>
            </View>

            {/* Box 2: Optional Background */}
            <View
              {...(dropzoneWebProps('bg') as object)}
              style={[
                styles.uploadCard,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.cardBadge, { color: palette.ink }]}>Ô 2 · Bối cảnh (Tùy chọn)</Text>
              <View style={[styles.previewBox, { borderColor: palette.border }]}>
                {bgPhoto ? (
                  <Image
                    source={{ uri: bgPhoto.previewUri }}
                    style={styles.fullImg}
                    resizeMode="contain"
                  />
                ) : (
                  <Text style={[styles.dropHint, { color: palette.muted }]}>
                    Kéo thả nền studio / phòng / gương (hoặc giữ nguyên nền gốc)
                  </Text>
                )}
              </View>
              <View style={styles.cardActions}>
                <EditorialButton
                  label="Chọn bối cảnh"
                  variant="secondary"
                  compact
                  onPress={() => void handlePickFile('bg')}
                  style={{ flex: 1 }}
                />
                {bgPhoto ? (
                  <EditorialButton
                    label="Xóa"
                    variant="ghost"
                    compact
                    onPress={() => setBgPhoto(null)}
                  />
                ) : null}
              </View>
            </View>

            {/* Box 3: Shop Garment */}
            <View
              style={[
                styles.uploadCard,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.cardBadge, { color: palette.accent }]}>
                Ô 3 · Trang phục Shop
              </Text>
              <View style={[styles.previewBox, { borderColor: palette.border }]}>
                {activeProduct ? (
                  <GarmentArtwork
                    uri={matchedGarmentImg?.url}
                    fit="contain"
                    altText={activeProduct.name}
                    height={176}
                    overrideToneHex={
                      selectedColor ? resolveColorSwatch(selectedColor) : undefined
                    }
                  />
                ) : (
                  <Text style={[styles.dropHint, { color: palette.muted }]}>Đang tải...</Text>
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
                      onPress={() => selectGarmentOption('color', clr)}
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

          <Text style={[styles.fieldLabel, { color: palette.ink }]}>
            Prompt bổ sung (ánh sáng, tư thế, phụ kiện...)
          </Text>
          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder="Ví dụ: Ánh sáng studio trong trẻo, cầm túi xách nhẹ, giữ đúng chất liệu lụa..."
            placeholderTextColor={palette.muted}
            style={[
              styles.promptInput,
              {
                color: palette.ink,
                backgroundColor: palette.surfaceSoft,
                borderColor: palette.border,
              },
            ]}
          />

          <Pressable
            onPress={() => setConsentAccepted((v) => !v)}
            style={styles.consentRow}
            accessibilityRole="checkbox"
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
            label={submitting ? 'Đang sinh 2 ảnh Try-On AI...' : 'Tạo 2 ảnh thử đồ AI'}
            loading={submitting}
            onPress={() => void handleGenerate()}
          />
        </View>

        {/* RIGHT COLUMN: 2-Variant Studio Result + Before/After + Download & Add to Cart */}
        <View
          style={[
            styles.colPanel,
            isWide && styles.colHalf,
            shadows.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <View style={styles.rowBetween}>
            <Text style={[styles.sectionTitle, { color: palette.ink }]}>
              Kết quả Studio ({aspectRatio})
            </Text>
            {resultUris.length > 0 ? (
              <View style={styles.chipRow}>
                {(['after', 'before'] as const).map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => setCompareMode(m)}
                    style={[
                      styles.pillChip,
                      {
                        borderColor: compareMode === m ? palette.accent : palette.border,
                        backgroundColor: compareMode === m ? palette.accentSoft : palette.surface,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: compareMode === m ? palette.accent : palette.ink },
                      ]}
                    >
                      {m === 'after' ? 'Sau (AI)' : 'Trước (Gốc)'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>

          {resultUris.length > 0 || progress.run ? (
            <>
            <View style={{ overflow: 'hidden', borderRadius: radius.md, width: '100%',
              maxWidth: preserveSourceFrame ? 460 * resultRatio : undefined, alignSelf: 'center' }}>
              <View
                style={[
                  styles.mainResultStage,
                  {
                    backgroundColor: palette.surfaceSoft,
                    borderColor: palette.border,
                    aspectRatio: resultRatio,
                  },
                ]}
              >
                {resultUris.length > 0 ? <Image
                  source={{
                    uri:
                      compareMode === 'before' && personPhoto
                        ? personPhoto.previewUri
                        : resultUris[activeVariantIdx],
                  }}
                  style={styles.fullImg}
                  resizeMode="contain"
                  onLoad={() => progress.finish('completed')}
                  onError={() => progress.finish('failed')}
                /> : null}
              </View>
              {progress.run ? <TryOnProgress key={progress.run.started} run={progress.run} /> : null}
            </View>
            {resultUris.length > 0 ? <>

              {/* 2 Generated Variants Selector */}
              <View style={styles.variantsGrid}>
                {resultUris.map((uri, idx) => {
                  const active = idx === activeVariantIdx && compareMode === 'after';
                  return (
                    <Pressable
                      key={uri}
                      onPress={() => {
                        setActiveVariantIdx(idx);
                        setCompareMode('after');
                      }}
                      style={[
                        styles.variantThumbCard,
                        {
                          borderColor: active ? palette.accent : palette.border,
                          backgroundColor: palette.surfaceSoft,
                        },
                      ]}
                    >
                      <Image source={{ uri }} style={styles.thumbImg} resizeMode="cover" />
                      <Text style={[styles.thumbLabel, { color: palette.ink }]}>
                        Biến thể {idx + 1}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.cardActions}>
                {Platform.OS === 'web' ? (
                  <EditorialButton
                    label="Tải ảnh PNG"
                    variant="secondary"
                    compact
                    onPress={handleDownloadActive}
                    style={{ flex: 1 }}
                  />
                ) : null}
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
            </> : null}
            </>
          ) : (
            <View
              style={[
                styles.emptyResultBox,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.emptyTitle, { color: palette.ink }]}>
                {config?.provider === 'colab-gpu'
                  ? 'Sẵn sàng tạo 2 ảnh AI sắc nét trên Colab T4 GPU'
                  : 'Cần kết nối Google Colab T4 GPU để sinh ảnh thay đồ thật'}
              </Text>
              <Text style={[styles.emptyBody, { color: palette.muted }]}>
                Phòng Thử Đồ AI không dùng cắt ghép 2D giả lên ảnh của bạn. Khi bật Live API + chạy
                notebook Google Colab miễn phí (`services/ai/colab_vton_server.ipynb`), kết quả sẽ
                trả về 2 ảnh thay trang phục ôm đúng dáng người, giữ nguyên khuôn mặt & phông nền.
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
                        onPress={() => selectGarmentOption('size', sz)}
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
  promptInput: {
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontFamily: typography.sans,
    fontSize: 13,
  },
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
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  mainResultStage: {
    width: '100%',
    maxHeight: 460,
    alignSelf: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  variantsGrid: { flexDirection: 'row', gap: spacing.sm },
  variantThumbCard: {
    flex: 1,
    borderRadius: radius.sm,
    borderWidth: 2,
    padding: spacing.xs,
    alignItems: 'center',
    gap: 4,
  },
  thumbImg: { width: '100%', height: 90, borderRadius: radius.xs },
  thumbLabel: { fontFamily: typography.sans, fontSize: 12, fontWeight: '600' },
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
