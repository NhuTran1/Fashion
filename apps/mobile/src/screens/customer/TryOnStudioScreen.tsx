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
import { EditorialButton, GarmentArtwork, StatusBadge } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, resolveColorSwatch, shadows, spacing, typography } from '../../theme/tokens';
import {
  ApiClientError,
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

import { StudioCamera } from './StudioCamera';
import { pollTryOnJob, tryOnJobLabels, tryOnRequest } from './tryOnJob';
import { TryOnPhotoPager } from './TryOnPhotoPager';

interface SelectedPhoto {
  previewUri: string;
  uploadFile: UploadFileInput;
}

/** Suy ra vùng thử mặc định theo tên sản phẩm. */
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

/** Mở Studio từ Catalog hoặc thanh điều hướng và quản lý ảnh, consent và job. */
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
  const { width, height } = useWindowDimensions();
  const android = Platform.OS === 'android';
  const compact = width < 768 || android;
  const previewHeight = Math.min(380, Math.round(height * 0.42));
  const isWide = width >= 960 && !android;

  const [config, setConfig] = useState<TryOnConfig | null>(null);
  const [configReachable, setConfigReachable] = useState(false);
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
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const jobOperation = useRef<AbortController | null>(null);
  const runTiming = useRef<{ started: number; uploadMs?: number; queueMs?: number; downloadMs?: number } | null>(null);
  const [jobUnconfirmed, setJobUnconfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [addingCart, setAddingCart] = useState(false);
  const photoKeys = useRef<string[]>([]);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const [job, setJob] = useState<TryOnJob | null>(null);
  const [resultUris, setResultUris] = useState<string[]>([]);
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const [compareMode, setCompareMode] = useState<'after' | 'before'>('after');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [sourceFrame, setSourceFrame] = useState<{ uri: string; ratio: number } | null>(null);
  const referenceOptions = config?.provider === 'catvton';
  const preserveSourceFrame = config?.provider === 'fashn-colab-dev';
  const sourceRatio = sourceFrame?.uri === personPhoto?.previewUri ? sourceFrame?.ratio : undefined;
  const resultRatio = (preserveSourceFrame && sourceRatio) || (aspectRatio === '9:16' ? 9 / 16 : 3 / 4);

  const palette = colors;
  const aiReady = Boolean(configReachable && config?.enabled && (!preserveSourceFrame || config.workerReady));
  const jobNeedsReview = !!job && (job.status === 'queued' || job.status === 'processing'
    || (job.status === 'completed' && resultUris.length === 0));
  const photoLocked = submitting || deletingPhoto || jobNeedsReview || jobUnconfirmed;

  const closeCamera = useCallback(() => setCameraActive(false), []);
  useEffect(() => () => jobOperation.current?.abort(), []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await fashionApi.getTryOnConfig();
        if (active) {
          setConfig(next);
          setConfigReachable(true);
        }
      } catch {
        if (active) setConfigReachable(false);
      } finally {
        if (active) timer = setTimeout(() => void refresh(), 5000);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  useEffect(() => {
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

  const activeAsset = config?.flatLayVariants?.find((asset) => asset.variantId === activeVariant?.id);

  /** Ưu tiên SKU có ảnh flat-lay khi người dùng đổi sản phẩm. */
  function chooseProductVariant(product: Product) {
    const ids = new Set(config?.flatLayVariants?.map((asset) => asset.variantId));
    return product.variants.find((variant) => ids.has(variant.id) && variant.stockQuantity > 0)
      ?? product.variants.find((variant) => ids.has(variant.id))
      ?? product.variants.find((variant) => variant.stockQuantity > 0) ?? product.variants[0];
  }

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
    const v = chooseProductVariant(prod);
    if (v) {
      setSelectedColor(v.color);
      setSelectedSize(v.size);
    }
  };

  useEffect(() => () => {
    if (personPhoto?.previewUri.startsWith('blob:')) URL.revokeObjectURL(personPhoto.previewUri);
  }, [personPhoto]);
  useEffect(() => {
    const uri = personPhoto?.previewUri;
    if (!uri || !preserveSourceFrame || compact) return;
    let active = true;
    Image.getSize(uri, (imageWidth, imageHeight) => {
      if (active && imageWidth > 0 && imageHeight > 0) setSourceFrame({ uri, ratio: imageWidth / imageHeight });
    }, () => undefined);
    return () => { active = false; };
  }, [compact, personPhoto?.previewUri, preserveSourceFrame]);
  useEffect(() => () => {
    if (bgPhoto?.previewUri.startsWith('blob:')) URL.revokeObjectURL(bgPhoto.previewUri);
  }, [bgPhoto]);
  useEffect(() => () => {
    for (const uri of resultUris) if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
  }, [resultUris]);

  /** Xóa ảnh đã tải cùng các kết quả liên quan trên máy chủ. */
  const deletePhoto = async () => {
    if (jobOperation.current || deletingPhoto) return;
    setDeletingPhoto(true);
    setErrorText(null);
    try {
      const keys = photoKeys.current;
      for (const key of keys) {
        await fashionApi.deleteTryOnPerson(key).catch((error: unknown) => {
          if (!(error instanceof ApiClientError && error.status === 404)) throw error;
        });
        photoKeys.current = photoKeys.current.filter((item) => item !== key);
      }
      setPersonPhoto(null);
      setBgPhoto(null);
      setConsentAccepted(false);
      setJob(null);
      setJobUnconfirmed(false);
      setResultUris([]);
    } catch (error) {
      handleApiError(error);
    } finally {
      setDeletingPhoto(false);
    }
  };

  /** Xóa kết quả đã chọn và giữ ảnh người để tiếp tục thử. */
  const deleteResult = async () => {
    if (!job || submitting || deletingPhoto) return;
    setDeletingPhoto(true);
    try {
      await fashionApi.deleteTryOnJob(job.id);
      setJob(null);
      setResultUris([]);
    } catch (error) {
      handleApiError(error);
    } finally {
      setDeletingPhoto(false);
    }
  };

  /** Chuyển sang xem lại ảnh và đặt lại consent dành cho ảnh trước. */
  function reviewPhoto(photo: SelectedPhoto) {
    if (jobOperation.current) {
      if (photo.previewUri.startsWith('blob:')) URL.revokeObjectURL(photo.previewUri);
      return;
    }
    setPersonPhoto(photo);
    closeCamera();
    setConsentAccepted(false);
    setJob(null);
    setResultUris([]);
    setCameraError(null);
    setErrorText(null);
  }

  /** Dùng ảnh trình duyệt làm ảnh người hoặc bối cảnh. */
  function applyWebFile(file: File, target: 'person' | 'bg') {
    if (photoLocked) return;
    const photo = {
      previewUri: URL.createObjectURL(file),
      uploadFile: { blob: file, fileName: file.name || `${target}.jpg`, mimeType: file.type || 'image/jpeg' },
    };
    if (target === 'person') reviewPhoto(photo);
    else setBgPhoto(photo);
    setErrorText(null);
  }

  /** Mở thư viện hoặc bộ chọn tệp và giữ tỷ lệ ảnh người trên Android. */
  const handlePickFile = async (target: 'person' | 'bg') => {
    setCameraError(null);
    setErrorText(null);
    if (photoLocked) return;
    closeCamera();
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
      allowsEditing: target !== 'person' || (!android && !preserveSourceFrame),
      aspect: aspectRatio === '9:16' ? [9, 16] : [3, 4],
      quality: 0.92,
    }).catch(() => { setCameraError('Không thể mở thư viện ảnh.'); return null; });
    if (picked && !picked.canceled && picked.assets[0]) {
      const a = picked.assets[0];
      if (android && a.mimeType && !['image/jpeg', 'image/png', 'image/webp'].includes(a.mimeType)) {
        setCameraError('Hãy chọn ảnh JPEG, PNG hoặc WebP.');
        return;
      }
      if (android && a.fileSize && a.fileSize > 5 * 1024 * 1024) {
        setCameraError('Ảnh vượt quá 5 MB. Hãy chọn ảnh nhỏ hơn.');
        return;
      }
      const photo: SelectedPhoto = {
        previewUri: a.uri,
        uploadFile: {
          uri: a.uri,
          fileName: a.fileName || `${target}-${Date.now()}.jpg`,
          mimeType: a.mimeType || 'image/jpeg',
        },
      };
      if (target === 'person') reviewPhoto(photo);
      else setBgPhoto(photo);
    }
  };

  /** Mở preview nhúng trên Web/Android và giữ camera hệ thống ở nền tảng còn lại. */
  const handleOpenCamera = async () => {
    setCameraError(null);
    setErrorText(null);
    if (photoLocked) return;
    if (Platform.OS === 'web' || android) {
      setCameraActive((active) => !active);
      return;
    }
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setCameraError('Vui lòng cấp quyền camera để chụp ảnh thử đồ.');
        return;
      }
      const picked = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'], allowsEditing: !preserveSourceFrame,
        aspect: aspectRatio === '9:16' ? [9, 16] : [3, 4], quality: 0.9,
      });
      if (picked.canceled) return;
      const asset = picked.assets[0];
      reviewPhoto({ previewUri: asset.uri, uploadFile: {
        uri: asset.uri, fileName: asset.fileName || `camera-${Date.now()}.jpg`, mimeType: asset.mimeType || 'image/jpeg',
      } });
    } catch {
      setCameraError('Không thể mở camera. Hãy thử lại hoặc chọn ảnh.');
    }
  };

  /** Tải ảnh một lần và tiếp tục job hiện tại khi kết nối bị gián đoạn. */
  async function followJob(initial: TryOnJob, signal: AbortSignal) {
    const current = await pollTryOnJob(initial, signal, (next) => {
      setJob(next);
      const timing = runTiming.current;
      if (next.status === 'processing' && timing && timing.queueMs === undefined) {
        const queueMs = Date.parse(next.updatedAt) - Date.parse(next.createdAt);
        if (Number.isFinite(queueMs) && queueMs >= 0) timing.queueMs = queueMs;
      }
    });
    if (!current || signal.aborted) return;
    if (current.status === 'failed') {
      setErrorText(current.errorMessage || 'Không thể hoàn tất thử đồ AI lúc này.');
      return;
    }
    if (!current.resultUrls?.length) throw new Error('Job đã hoàn thành nhưng chưa có ảnh kết quả.');
    const downloadStarted = performance.now();
    const loaded: string[] = [];
    try {
      await tryOnRequest(signal, 60_000, 'Hết thời gian tải ảnh. Hãy thử tải lại ảnh của job.', async (requestSignal) => {
        // Giữ các biến thể ảnh khi dịch vụ AI trả nhiều kết quả.
        for (const path of current.resultUrls ?? []) {
          loaded.push(await fashionApi.loadAuthorizedImageUri(path, requestSignal));
        }
      });
      if (signal.aborted) return;
      if (runTiming.current) runTiming.current.downloadMs = performance.now() - downloadStarted;
      setResultUris(loaded);
      setActiveVariantIdx(0);
      setCompareMode('after');
      if (!isWide) requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
      showToast('success', 'Ảnh thử đồ AI đã sẵn sàng.');
    } finally {
      if (signal.aborted || loaded.length !== current.resultUrls.length) {
        for (const uri of loaded) if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
      }
    }
  }

  /** Ghi thời gian thực tế sau khi ảnh AI đầu tiên được hiển thị. */
  function recordResultDisplay() {
    const timing = runTiming.current;
    if (!timing || !job || compareMode !== 'after') return;
    runTiming.current = null;
    if (__DEV__) {
      console.info('Try-On timing', { jobId: job.id, ...timing, totalMs: performance.now() - timing.started });
    }
  }

  /** Khóa request đồng bộ trong lúc tải ảnh lên hoặc đợi job. */
  async function runJob(action: (signal: AbortSignal) => Promise<void>) {
    if (jobOperation.current) return;
    const controller = new AbortController();
    jobOperation.current = controller;
    setSubmitting(true);
    setErrorText(null);
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setErrorText(error instanceof ApiClientError
          ? handleApiError(error, 'Không thể kết nối dịch vụ thử đồ.')
          : error instanceof Error ? error.message : 'Không thể kết nối dịch vụ thử đồ.');
      }
    } finally {
      jobOperation.current = null;
      if (!controller.signal.aborted) setSubmitting(false);
    }
  }

  /** Tải ảnh sau consent và tạo một job mỗi lần người dùng gửi. */
  const handleGenerate = async () => {
    if (jobOperation.current || jobNeedsReview || jobUnconfirmed) return;
    if (!user) {
      showToast('info', 'Vui lòng đăng nhập tài khoản để thử đồ AI.');
      navigate({ name: 'auth', mode: 'login' });
      return;
    }
    if (!aiReady || !personPhoto || !activeProduct || !activeVariant || !consentAccepted
      || (preserveSourceFrame && !activeAsset)) return;

    closeCamera();
    await runJob(async (signal) => {
      const timing: NonNullable<typeof runTiming.current> = { started: performance.now() };
      runTiming.current = timing;
      setJob(null);
      setResultUris([]);
      const personUp = await tryOnRequest(signal, 60_000, 'Hết thời gian tải ảnh lên. Hãy kiểm tra mạng và thử lại.',
        (requestSignal) => fashionApi.uploadTryOnPerson(personPhoto.uploadFile, true, undefined, requestSignal));
      photoKeys.current.push(personUp.key);
      const bgUp = bgPhoto && referenceOptions
        ? await tryOnRequest(signal, 60_000, 'Hết thời gian tải ảnh bối cảnh.',
          (requestSignal) => fashionApi.uploadTryOnBackground(bgPhoto.uploadFile, requestSignal))
        : undefined;
      if (bgUp) photoKeys.current.push(bgUp.key);
      timing.uploadMs = performance.now() - timing.started;

      let created: TryOnJob;
      try {
        created = await tryOnRequest(signal, 20_000, 'Chưa nhận được mã job.',
          (requestSignal) => fashionApi.createTryOnJob({
            personImageKey: personUp.key,
            backgroundImageKey: bgUp?.key,
            productId: activeProduct.id,
            variantId: activeVariant.id,
            garmentType: activeAsset ? (activeAsset.category === 'bottoms' ? 'lower_body' : 'upper_body') : garmentType,
            aspectRatio,
            prompt: referenceOptions ? prompt.trim() || undefined : undefined,
          }, requestSignal));
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ApiClientError && (error.status < 500 && error.status !== 408
          || error.code === 'AI_WORKER_OFFLINE')) throw error;
        setJobUnconfirmed(true);
        throw new Error('Mất kết nối khi gửi job. Chưa xác định được job đã được tạo hay chưa. Hãy kiểm tra với người vận hành trước khi gửi lại.', { cause: error });
      }
      if (!signal.aborted) await followJob(created, signal);
    });
  };

  const handleDownloadActive = () => {
    const uri = resultUris[activeVariantIdx];
    if (!uri || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const link = document.createElement('a');
    link.href = uri;
    link.download = `ns-tryon-${aspectRatio.replace(':', 'x')}-v${activeVariantIdx + 1}.png`;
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

  const setShowOriginal = useCallback((original: boolean) => setCompareMode(original ? 'before' : 'after'), []);
  const resultError = () => showToast('error', 'Không hiển thị được ảnh kết quả.');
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
      ref={scrollRef}
      style={[styles.container, { backgroundColor: palette.canvas }]}
      contentContainerStyle={[styles.content, compact && styles.compactContent]}
    >
      <View
        style={[
          styles.studioHeader,
          shadows.soft,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <View style={[styles.headerLeft, compact && styles.compactHeader]}>
          <EditorialButton label="‹ Quay lại" variant="secondary" compact onPress={goBack} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.pageTitle, { color: palette.ink }]}>
              Thử đồ AI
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
          <StatusBadge label={aiReady ? 'AI sẵn sàng' : preserveSourceFrame ? 'Worker Offline' : 'AI Offline'}
            tone={aiReady ? 'success' : 'warning'} />
        </View>
      </View>

      {/* Main Two-Column Parallel Studio Workspace */}
      <View style={[styles.columns, isWide && styles.columnsDesktop]}>
        {/* LEFT COLUMN: 3 Visual Reference Inputs + Prompt + Ratio */}
        <View
          style={[
            styles.colPanel,
            isWide && styles.colHalf,
            compact && styles.compactPanel,
            shadows.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >

          {/* 3 Independent Visual Cards Grid */}
          <View style={[styles.threeCardsRow, compact && styles.compactCards]}>
            {/* Box 1: Person Reference */}
            <View
              {...(dropzoneWebProps('person') as object)}
              style={[
                styles.uploadCard,
                compact && styles.compactUploadCard,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.cardBadge, { color: palette.accent }]}>
                {personPhoto && !cameraActive ? 'Xem lại ảnh' : 'Ảnh của bạn'}
              </Text>
              {cameraActive ? (
                <StudioCamera height={previewHeight} onPhoto={reviewPhoto} onClose={closeCamera} onError={setCameraError} />
              ) : (
                <View style={[styles.previewBox, { borderColor: palette.border },
                  compact ? { height: personPhoto ? previewHeight : 104 }
                    : preserveSourceFrame && sourceRatio ? { height: undefined, aspectRatio: sourceRatio } : null]}>
                  {personPhoto ? (
                    <Image
                      source={{ uri: personPhoto.previewUri }}
                      accessibilityLabel="Ảnh của bạn"
                      style={styles.fullImg}
                      resizeMode="contain"
                    />
                  ) : (
                    <Text style={[styles.dropHint, { color: palette.muted }]}>
                      {android ? 'Chụp ảnh hoặc chọn ảnh từ thư viện' : 'Kéo thả ảnh hoặc bật camera'}
                    </Text>
                  )}
                </View>
              )}
              {cameraError ? <Text accessibilityRole="alert" style={styles.errText}>{cameraError}</Text> : null}
              <View style={styles.cardActions}>
                <EditorialButton
                  label={cameraActive ? 'Tắt camera' : personPhoto ? 'Chụp lại' : 'Mở camera'}
                  variant={cameraActive ? 'secondary' : 'primary'}
                  onPress={() => void handleOpenCamera()}
                  disabled={photoLocked}
                  style={{ flex: 1, minHeight: 44 }}
                />
                <EditorialButton
                  label="Chọn thư viện"
                  variant="secondary"
                  disabled={photoLocked}
                  onPress={() => void handlePickFile('person')}
                  style={{ flex: 1, minHeight: 44 }}
                />
              </View>
            </View>

            {referenceOptions ? (
              <View
                {...(dropzoneWebProps('bg') as object)}
                style={[
                  styles.uploadCard,
                  compact && styles.compactUploadCard,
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

            ) : null}
            {/* Box 3: Shop Garment */}
            <View
              style={[
                styles.uploadCard,
                compact && styles.compactUploadCard,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.cardBadge, { color: palette.accent }]}>
                Ô 3 · Trang phục Shop
              </Text>
              <View style={[styles.previewBox, { borderColor: palette.border }, compact && styles.compactGarment]}>
                {activeProduct ? (
                  <GarmentArtwork
                    uri={matchedGarmentImg?.url}
                    fit="contain"
                    altText={activeProduct.name}
                    height={compact ? 100 : 176}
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

          <View style={[styles.metaSplitRow, compact && styles.compactOptions]}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: palette.ink }]}>{preserveSourceFrame ? 'Màu' : 'Vùng thử & Màu'}</Text>
              <View style={styles.chipRow}>
                {!preserveSourceFrame && (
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
          </View>

          <Text style={[styles.fieldLabel, { color: palette.ink }]}>Kích cỡ</Text>
          <View style={styles.chipRow}>
            {sizeList.map((size) => (
              <Pressable key={size} accessibilityRole="button" accessibilityState={{ selected: size === selectedSize }}
                style={[styles.pillChip, { borderColor: size === selectedSize ? palette.accent : palette.border }]}
                onPress={() => selectGarmentOption('size', size)}>
                <Text style={[styles.pillText, { color: palette.ink }]}>{size}</Text>
              </Pressable>
            ))}
          </View>

          {!preserveSourceFrame ? (
            <View style={styles.optionalControls}>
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

              {referenceOptions ? <>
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
              </> : null}
            </View>
          ) : null}

          <Pressable
            disabled={photoLocked}
            aria-checked={consentAccepted}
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

          {preserveSourceFrame && activeVariant && !activeAsset ? (
            <Text style={styles.errText}>Biến thể này chưa có ảnh flat-lay để thử đồ.</Text>
          ) : null}
          {job || submitting ? (
            <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={styles.jobStatus}>
              {job ? tryOnJobLabels[job.status] : 'Đang gửi ảnh…'}
            </Text>
          ) : null}
          {personPhoto && !submitting ? (
            <EditorialButton label="Xóa ảnh và kết quả" variant="secondary" disabled={deletingPhoto} onPress={() => void deletePhoto()} />
          ) : null}
          {jobNeedsReview && job && !submitting ? (
            <EditorialButton label={job.status === 'completed' ? 'Tải lại ảnh kết quả' : 'Kiểm tra lại job'}
              variant="secondary" onPress={() => void runJob((signal) => followJob(job, signal))} />
          ) : null}
          <EditorialButton
            label={submitting ? 'Đang thử đồ…' : 'Thử đồ AI'}
            loading={submitting}
            disabled={photoLocked || cameraActive || (user ? !aiReady || !personPhoto || !activeVariant
              || !consentAccepted || (preserveSourceFrame && !activeAsset) : false)}
            onPress={() => void handleGenerate()}
          />
        </View>

        {/* RIGHT COLUMN: 2-Variant Studio Result + Before/After + Download & Add to Cart */}
        <View
          style={[
            styles.colPanel,
            isWide && styles.colHalf,
            compact && styles.compactPanel,
            shadows.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <View style={styles.rowBetween}>
            <Text style={[styles.sectionTitle, { color: palette.ink }]}>
              Kết quả thử đồ
            </Text>
            {!compact && resultUris.length > 0 ? (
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

          {resultUris.length > 0 ? (
            <>
              {compact && personPhoto ? (
                <TryOnPhotoPager before={personPhoto.previewUri} after={resultUris[activeVariantIdx]}
                  showOriginal={compareMode === 'before'} setShowOriginal={setShowOriginal}
                  onResultLoad={recordResultDisplay} onResultError={resultError} height={previewHeight} />
              ) : (
                <View
                  style={{ overflow: 'hidden', borderRadius: radius.md, width: '100%',
                    maxWidth: preserveSourceFrame ? 460 * resultRatio : undefined, alignSelf: 'center' }}
                >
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
                    <Image
                      source={{ uri: compareMode === 'before' && personPhoto ? personPhoto.previewUri : resultUris[activeVariantIdx] }}
                      style={styles.fullImg}
                      resizeMode="contain"
                      onLoad={recordResultDisplay}
                      onError={resultError}
                    />
                  </View>
                </View>
              )}

              {resultUris.length > 1 ? (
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
                        {!compact ? <Image source={{ uri }} style={styles.thumbImg} resizeMode="cover" /> : null}
                        <Text style={[styles.thumbLabel, { color: palette.ink }]}>
                          Biến thể {idx + 1}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <View style={styles.cardActions}>
                <EditorialButton label="Xóa kết quả" variant="secondary" disabled={deletingPhoto} onPress={() => void deleteResult()} />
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
            </>
          ) : (
            <View
              style={[
                styles.emptyResultBox,
                { backgroundColor: palette.surfaceSoft, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.emptyTitle, { color: palette.ink }]}>
                {job?.status === 'failed' ? 'Thử đồ thất bại' : 'Ảnh AI sẽ xuất hiện tại đây'}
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
  compactContent: { paddingHorizontal: 10, paddingBottom: spacing.xl },
  compactHeader: { minWidth: 0, flexBasis: '100%' },
  compactPanel: { padding: spacing.sm, gap: spacing.sm },
  compactCards: { flexDirection: 'column', flexWrap: 'nowrap' },
  compactUploadCard: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', minWidth: 0, width: '100%' },
  compactGarment: { height: 104 },
  compactOptions: { flexDirection: 'column' },
  optionalControls: { gap: spacing.sm },
  jobStatus: { color: colors.ink, fontWeight: '600' },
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
