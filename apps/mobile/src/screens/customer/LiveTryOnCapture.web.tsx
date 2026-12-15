import { Feather } from '@expo/vector-icons';
import React, { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { fashionApi, resolveApiMediaUrl } from '../../api/client';
import { TryOnProgress, useTryOnProgress } from '../../components/TryOnProgress';
import { ApiClientError, type Product, type TryOnConfig, type TryOnJob } from '../../types/api';
import { captureTryOnFrame, isTryOnFrameReady } from './liveTryOnCaptureFrame.web';
import { checkPersonFraming, preparePersonPhoto, type PersonPhoto } from './liveTryOnPersonPhoto.web';
import { pollTryOnJob, tryOnRequest } from './tryOnJob';
import { TryOnPhotoPager } from './TryOnPhotoPager';

export type Capture = PersonPhoto & { source: 'camera' | 'device'; url: string };
export type CapturePhase = 'capture' | 'prepare' | 'upload' | 'poll';

const jobLabels = {
  queued: 'Đang chờ xử lý (Queued)',
  processing: 'AI đang xử lý ảnh (Processing)',
  completed: 'Hoàn tất (Completed)',
  failed: 'Xử lý thất bại (Failed)',
};

const cardStyle: CSSProperties = {
  border: '1px solid #E3EAE6',
  borderRadius: 16,
  padding: 16,
  marginTop: 16,
  backgroundColor: '#FFFFFF',
  boxShadow: '0 2px 10px rgba(14, 42, 26, 0.04)',
  boxSizing: 'border-box',
  width: '100%',
  minWidth: 0,
};

const btnBase: CSSProperties = {
  border: '1px solid #C9D6CF',
  borderRadius: 12,
  padding: '0 14px',
  minHeight: 42,
  height: 42,
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  backgroundColor: '#FFFFFF',
  color: '#1E242B',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  boxSizing: 'border-box',
  whiteSpace: 'nowrap',
};

const btnPrimary: CSSProperties = {
  ...btnBase,
  backgroundColor: '#0E8A44',
  borderColor: '#0E8A44',
  color: '#FFFFFF',
};

const downloadLink: CSSProperties = {
  ...btnBase,
  textDecoration: 'none',
};

const compareGrid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
  gap: 16,
  marginTop: 12,
};

const photoStyle: CSSProperties = {
  position: 'relative',
  width: '100%',
  backgroundColor: '#F6F8F7',
};
const photoContentStyle: CSSProperties = {
  position: 'absolute', inset: 0, display: 'block', width: '100%', height: '100%', objectFit: 'contain',
};

const photoFigure: CSSProperties = { margin: 0, maxWidth: '100%', minWidth: 0 };

export interface LiveTryOnCaptureState {
  progress: ReturnType<typeof useTryOnProgress>;
  photo: Capture | null;
  reviewPhoto: Capture | null;
  devicePhoto: Capture | null;
  config: TryOnConfig | null;
  fashn: boolean;
  offline: boolean;
  choices: Product[];
  selectedVariantId: string;
  product: Product | undefined;
  garmentImage: Product['images'][number] | undefined;
  consent: boolean;
  setConsent: (value: boolean) => void;
  setVariantId: (id: string) => void;
  job: TryOnJob | null;
  result: string;
  phase: CapturePhase | null;
  pending: boolean;
  jobUnconfirmed: boolean;
  error: string;
  framing: { url: string; valid: boolean | null } | null;
  pickerRef: RefObject<HTMLInputElement | null>;
  reviewHeadingRef: RefObject<HTMLHeadingElement | null>;
  takePhoto: () => Promise<void>;
  choosePhoto: (file: File) => Promise<void>;
  retakePhoto: () => void;
  discardPhoto: () => void;
  submitConfirmedPhoto: () => Promise<void>;
  retryPoll: () => void;
  scrollToReview: () => void;
}

/** Hook quản lý toàn bộ trạng thái chụp/tải ảnh người, consent và FASHN Try-On job. */
export function useLiveTryOnCapture({
  videoRef,
  mirror,
  canCapture,
  signedIn,
  onReturnToCamera,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  mirror: boolean;
  canCapture: boolean;
  signedIn: boolean;
  onReturnToCamera: () => void;
}): LiveTryOnCaptureState {
  const [photo, setPhoto] = useState<Capture | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [config, setConfig] = useState<TryOnConfig | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [variantId, setVariantId] = useState('');
  const [consent, setConsent] = useState(false);
  const [job, setJob] = useState<TryOnJob | null>(null);
  const [result, setResult] = useState('');
  const progress = useTryOnProgress();
  const [jobUnconfirmed, setJobUnconfirmed] = useState(false);
  const [phase, setPhase] = useState<CapturePhase | null>(null);
  const [error, setError] = useState('');
  const [framing, setFraming] = useState<{ url: string; valid: boolean | null } | null>(null);
  const operation = useRef<AbortController | null>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const lastReviewedUrl = useRef<string | null>(null);

  const fashn = config?.provider === 'fashn-colab-dev';
  const offline = Boolean(fashn && !config?.workerReady);
  const assets = config?.flatLayVariants;
  const productIds = [...new Set(assets?.map((item) => item.productId))].join(',');
  const choices = products
    .map((item) => ({
      ...item,
      variants: item.variants.filter(
        (variant) =>
          !fashn ||
          assets?.some(
            (entry) =>
              entry.productId === item.id &&
              entry.variantId === variant.id &&
              item.images.some((image) => image.id === entry.imageId),
          ),
      ),
    }))
    .filter((item) => item.variants.length > 0);

  const selectedVariantId = variantId || (fashn ? choices[0]?.variants[0]?.id ?? '' : '');
  const product = choices.find((item) =>
    item.variants.some((variant) => variant.id === selectedVariantId),
  );
  const asset = assets?.find(
    (item) => item.variantId === selectedVariantId && item.productId === product?.id,
  );
  const garmentImage = fashn
    ? product?.images.find((item) => item.id === asset?.imageId)
    : product?.images[0];
  const pending = job?.status === 'queued' || job?.status === 'processing';
  const reviewPhoto = showReview ? photo : null;
  const devicePhoto = reviewPhoto?.source === 'device' ? reviewPhoto : null;
  const handWorker = useRef<Worker | null>(null);
  const reviewedHands = useRef<{ blob: Blob; hands: [number, number][][] } | null>(null);
  const handPhotoId = useRef(0);

  useEffect(() => () => {
    handWorker.current?.terminate();
    handWorker.current = null;
  }, []);

  // Nhận diện trong lúc xem lại ảnh. Gửi ảnh không chờ worker.
  useEffect(() => {
    if (!fashn || !reviewPhoto) return;
    const { blob } = reviewPhoto;
    const id = ++handPhotoId.current;
    let active = true;
    reviewedHands.current = null;
    try {
      const worker = handWorker.current ??= new Worker('/tryon-hand-worker.js');
      worker.onmessage = ({ data }) => {
        if (active && data.id === id && data.hands.length > 0) {
          reviewedHands.current = { blob, hands: data.hands };
        }
      };
      void createImageBitmap(blob).then(bitmap => {
        if (active) worker.postMessage({ id, bitmap }, [bitmap]);
        else bitmap.close();
      }).catch(() => undefined);
    } catch {
      // Trình duyệt thiếu Worker vẫn gửi ảnh theo luồng hiện tại.
    }
    return () => { active = false; };
  }, [fashn, reviewPhoto]);

  useEffect(() => {
    let active = true;
    void fashionApi
      .getTryOnConfig()
      .then((next) => {
        if (active) setConfig(next);
      })
      .catch(() => {
        if (active) setError('Không đọc được cấu hình thử đồ AI.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!fashn) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const next = await fashionApi.getTryOnConfig();
        if (active) setConfig(next);
      } catch {
        if (active) setConfig((previous) => previous && { ...previous, workerReady: false });
      } finally {
        if (active) timer = setTimeout(() => void refresh(), 3000);
      }
    };
    timer = setTimeout(() => void refresh(), 3000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [fashn]);

  useEffect(() => {
    if (!config?.enabled) return;
    let active = true;
    const catalog = fashn
      ? Promise.allSettled(
          productIds ? productIds.split(',').map((id) => fashionApi.getProduct(id)) : [],
        ).then((results) =>
          results.flatMap((item) => (item.status === 'fulfilled' ? [item.value] : [])),
        )
      : fashionApi.listProducts({ q: 'áo thun', pageSize: 20 }).then(({ items }) => items);
    void catalog
      .then((items) => {
        if (active) setProducts(items.filter((item) => item.images.length && item.variants.length));
      })
      .catch(() => {
        if (active) setError('Không tải được danh sách áo thun từ catalog.');
      });
    return () => {
      active = false;
    };
  }, [config?.enabled, fashn, productIds]);

  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => () => { if (result) URL.revokeObjectURL(result); }, [result]);

  useEffect(() => {
    const heading = reviewHeadingRef.current;
    if (!reviewPhoto || !heading || lastReviewedUrl.current === reviewPhoto.url) return;
    lastReviewedUrl.current = reviewPhoto.url;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [reviewPhoto]);

  useEffect(() => {
    if (!devicePhoto) return;
    const controller = new AbortController();
    const { signal } = controller;
    void checkPersonFraming(devicePhoto.blob, signal)
      .catch(() => null)
      .then((valid) => {
        if (!signal.aborted) setFraming({ url: devicePhoto.url, valid });
      });
    return () => controller.abort();
  }, [devicePhoto]);

  async function run(startPhase: CapturePhase, actionFor: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    operation.current = controller;
    setPhase(startPhase);
    setError('');
    try {
      await actionFor(signal);
    } catch (failure) {
      if (!signal.aborted) {
        if (startPhase === 'upload' || startPhase === 'poll') progress.finish('failed');
        setError(failure instanceof Error ? failure.message : 'Không thể hoàn tất thao tác thử đồ.');
      }
    } finally {
      operation.current = null;
      if (!signal.aborted) setPhase(null);
    }
  }

  function review(input: PersonPhoto, source: Capture['source']) {
    progress.reset();
    setPhoto({ ...input, source, url: URL.createObjectURL(input.blob) });
    setShowReview(true);
    setConsent(false);
    setJob(null);
    setResult('');
  }

  /** Chụp video nguồn và bỏ ảnh nếu camera đã đổi phiên trong lúc mã hóa JPEG. */
  async function takePhoto() {
    const video = videoRef.current;
    if (!video || !canCapture || !isTryOnFrameReady(video)) return;
    const stream = video.srcObject;
    await run('capture', async (signal) => {
      const input = await captureTryOnFrame(video, mirror);
      if (!signal.aborted && video.srcObject === stream && isTryOnFrameReady(video)) review(input, 'camera');
    });
  }

  async function choosePhoto(file: File) {
    await run('prepare', async (signal) => {
      const input = await preparePersonPhoto(file);
      if (!signal.aborted) review(input, 'device');
    });
  }

  function retakePhoto() {
    if (operation.current || pending) return;
    progress.reset();
    setShowReview(false);
    setConsent(false);
    setJob(null);
    setResult('');
    setError('');
    onReturnToCamera();
  }

  function discardPhoto() {
    if (operation.current || pending) return;
    progress.reset();
    setPhoto(null);
    setShowReview(false);
    setConsent(false);
    setJob(null);
    setResult('');
    setError('');
    onReturnToCamera();
  }

  /** Tiếp tục job hiện có và tải ảnh kết quả qua phiên của người dùng. */
  async function followJob(initial: TryOnJob, signal: AbortSignal) {
    setPhase('poll');
    const completed = await pollTryOnJob(initial, signal, setJob);
    if (signal.aborted) return;
    if (completed?.status !== 'completed') {
      progress.finish('failed');
      return;
    }

    const path = completed.resultUrls?.[0];
    const basePath = `/api/v1/tryon/jobs/${completed.id}/result`;
    if (path !== basePath && path !== `${basePath}/0` && path !== `${basePath}/1`) {
      throw new Error('Job hoàn tất nhưng đường dẫn ảnh kết quả không hợp lệ.');
    }
    const url = await tryOnRequest(signal, 60_000, 'Hết thời gian tải ảnh. Hãy thử tải lại ảnh của job.',
      (requestSignal) => fashionApi.loadAuthorizedImageUri(path, requestSignal));
    if (signal.aborted) URL.revokeObjectURL(url);
    else setResult(url);
  }

  /** Chỉ gửi ảnh đã duyệt và khóa gửi lại nếu chưa xác định được kết quả tạo job. */
  async function submitConfirmedPhoto() {
    if (
      !reviewPhoto ||
      !consent ||
      !signedIn ||
      !config?.enabled ||
      !product ||
      pending ||
      jobUnconfirmed ||
      offline ||
      (fashn && (!asset || !garmentImage))
    ) {
      return;
    }
    await run('upload', async (signal) => {
      progress.start();
      setJob(null);
      setResult('');
      const upload = await tryOnRequest(signal, 60_000, 'Hết thời gian tải ảnh lên. Hãy kiểm tra mạng và thử lại.',
        (requestSignal) => fashionApi.uploadTryOnPerson(
          { blob: reviewPhoto.blob, fileName: reviewPhoto.fileName, mimeType: reviewPhoto.blob.type },
          true, reviewedHands.current?.blob === reviewPhoto.blob ? reviewedHands.current.hands : undefined, requestSignal,
        ));
      if (signal.aborted) return;
      let created: TryOnJob;
      try {
        created = await tryOnRequest(signal, 20_000, 'Chưa nhận được mã job.',
          (requestSignal) => fashionApi.createTryOnJob({
            personImageKey: upload.key,
            productId: product.id,
            variantId: selectedVariantId,
            garmentType: asset?.category === 'bottoms' ? 'lower_body' : 'upper_body',
            aspectRatio: '3:4',
          }, requestSignal));
      } catch (failure) {
        if (signal.aborted) return;
        if (failure instanceof ApiClientError && (failure.status < 500 && failure.status !== 408
          || failure.code === 'AI_WORKER_OFFLINE')) throw failure;
        setJobUnconfirmed(true);
        throw new Error('Mất kết nối khi gửi job. Chưa xác định được job đã được tạo hay chưa.', { cause: failure });
      }
      if (!signal.aborted) await followJob(created, signal);
    });
  }

  function retryPoll() {
    if (!job || result) return;
    void run('poll', (signal) => {
      progress.resume();
      return followJob(job, signal);
    });
  }

  function scrollToReview() {
    reviewHeadingRef.current?.focus({ preventScroll: true });
    reviewHeadingRef.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }

  return {
    progress,
    photo,
    reviewPhoto,
    devicePhoto,
    config,
    fashn,
    offline,
    choices,
    selectedVariantId,
    product,
    garmentImage,
    consent,
    setConsent,
    setVariantId,
    job,
    result,
    phase,
    pending,
    jobUnconfirmed,
    error,
    framing,
    pickerRef,
    reviewHeadingRef,
    takePhoto,
    choosePhoto,
    retakePhoto,
    discardPhoto,
    submitConfirmedPhoto,
    retryPoll,
    scrollToReview,
  };
}

/** Phần 3 trong Panel điều khiển: Chọn trang phục, xem ảnh đã chọn, Consent và nút Thử đồ AI. */
export function TryOnAiSection({
  state,
  signedIn,
}: {
  state: LiveTryOnCaptureState;
  signedIn: boolean;
}): React.ReactElement {
  const {
    reviewPhoto,
    config,
    fashn,
    offline,
    choices,
    selectedVariantId,
    product,
    garmentImage,
    consent,
    setConsent,
    setVariantId,
    job,
    result,
    phase,
    pending,
    jobUnconfirmed,
    error,
    submitConfirmedPhoto,
    retryPoll,
    scrollToReview,
  } = state;

  const canSubmit =
    Boolean(reviewPhoto) &&
    consent &&
    signedIn &&
    Boolean(config?.enabled) &&
    Boolean(product) &&
    phase === null &&
    !pending &&
    !jobUnconfirmed &&
    !offline &&
    (!fashn || Boolean(garmentImage));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {config?.enabled && signedIn ? (
        <>
          {fashn && !choices.length ? (
            <p style={{ fontSize: 12, color: '#64706A', margin: 0 }}>
              Chưa có trang phục hỗ trợ thử đồ AI khả dụng.
            </p>
          ) : (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {garmentImage ? (
                <img
                  src={resolveApiMediaUrl(garmentImage.url)}
                  alt={product?.name ?? 'Trang phục'}
                  style={{
                    width: 44,
                    height: 44,
                    objectFit: 'contain',
                    borderRadius: 8,
                    border: '1px solid #E3EAE6',
                    backgroundColor: '#F6F8F7',
                    flexShrink: 0,
                  }}
                />
              ) : null}
              <label style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: '#1E242B' }}>
                {fashn ? 'Trang phục thử AI' : 'Áo thử AI'}
                <select
                  value={product ? selectedVariantId : ''}
                  disabled={phase !== null || pending || !!result}
                  onChange={(event) => setVariantId(event.currentTarget.value)}
                  style={{
                    marginTop: 4,
                    width: '100%',
                    height: 36,
                    borderRadius: 8,
                    border: '1px solid #C9D6CF',
                    padding: '0 8px',
                    fontSize: 13,
                    backgroundColor: '#FFFFFF',
                    color: '#1E242B',
                  }}
                >
                  <option value="">{fashn ? 'Chọn áo/quần flat-lay' : 'Chọn áo thun'}</option>
                  {choices.map((item) => (
                    <optgroup key={item.id} label={item.name}>
                      {item.variants.map((variant) => (
                        <option key={variant.id} value={variant.id}>
                          {variant.color} · {variant.size}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            </div>
          )}

          {reviewPhoto ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                backgroundColor: '#F6F8F7',
                border: '1px solid #E3EAE6',
                borderRadius: 10,
                padding: '6px 10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <img
                  src={reviewPhoto.url}
                  alt="Ảnh người đã chọn"
                  style={{ width: 32, height: 32, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                />
                <span style={{ fontSize: 12, color: '#1E242B', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {reviewPhoto.width}×{reviewPhoto.height}px
                </span>
              </div>
              <button
                type="button"
                onClick={scrollToReview}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: '#0E8A44',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  padding: '4px 6px',
                }}
              >
                Xem lại
              </button>
            </div>
          ) : (
            <p style={{ fontSize: 12, color: '#64706A', margin: 0 }}>
              Chụp ảnh từ camera hoặc tải ảnh người để bắt đầu thử đồ AI.
            </p>
          )}

          {reviewPhoto && (!job || job.status === 'failed') ? (
            <>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#1E242B', cursor: 'pointer', lineHeight: 1.4 }}>
                <input
                  type="checkbox"
                  checked={consent}
                  disabled={phase !== null}
                  onChange={(event) => setConsent(event.currentTarget.checked)}
                  style={{ marginTop: 2, accentColor: '#0E8A44' }}
                />
                <span>
                  {fashn
                    ? 'Đồng ý gửi ảnh đang xem sang Google Colab để xử lý tạm thời.'
                    : 'Đồng ý gửi ảnh gốc để xử lý tạm thời.'}
                </span>
              </label>

              <button
                type="button"
                style={{ ...btnPrimary, width: '100%', opacity: canSubmit ? 1 : 0.45, cursor: canSubmit ? 'pointer' : 'not-allowed' }}
                disabled={!canSubmit}
                onClick={() => void submitConfirmedPhoto()}
              >
                <Feather name="cpu" size={15} color="#FFFFFF" />
                <span>{job?.status === 'failed' ? 'Thử lại' : 'Thử đồ AI'}</span>
              </button>
            </>
          ) : null}
        </>
      ) : (
        <p style={{ fontSize: 12, color: '#64706A', margin: 0 }}>
          {config?.enabled ? 'Đăng nhập để gửi ảnh thử đồ AI.' : 'Dịch vụ thử đồ AI hiện chưa bật.'}
        </p>
      )}

      {phase === 'capture' || phase === 'prepare' || phase === 'upload' || job ? (
        <div
          role="status"
          style={{
            fontSize: 12,
            fontWeight: 600,
            padding: '7px 10px',
            borderRadius: 10,
            backgroundColor: job?.status === 'failed' ? '#FEECEC' : '#E6F5EC',
            color: job?.status === 'failed' ? '#DC2626' : '#0E8A44',
          }}
        >
          {phase === 'capture'
            ? 'Đang chụp ảnh…'
            : phase === 'prepare'
              ? 'Đang chuẩn bị ảnh…'
              : phase === 'upload'
                ? 'Đang tải ảnh lên…'
                : job && jobLabels[job.status]}
        </div>
      ) : null}

      {error || job?.errorMessage || jobUnconfirmed ? (
        <p role="alert" style={{ fontSize: 12, color: '#DC2626', margin: 0 }}>
          {error || job?.errorMessage || 'Chưa xác định được job đã được tạo hay chưa.'}
        </p>
      ) : null}

      {job && phase === null && !result && (pending || job.status === 'completed') ? (
        <button type="button" style={{ ...btnBase, width: '100%' }} onClick={retryPoll}>
          Kiểm tra lại
        </button>
      ) : null}
    </div>
  );
}

/** Vùng Xem lại ảnh & So sánh kết quả FASHN phía dưới Camera Workspace. */
export function TryOnReviewSection({ state, compact }: { state: LiveTryOnCaptureState; compact: boolean }): React.ReactElement | null {
  const { progress } = state;
  const { height } = useWindowDimensions();
  const [originalFor, setOriginalFor] = useState('');
  const {
    reviewPhoto,
    devicePhoto,
    result,
    phase,
    pending,
    framing,
    pickerRef,
    reviewHeadingRef,
    retakePhoto,
    discardPhoto,
  } = state;

  if (!reviewPhoto) return null;
  const aspectRatio = reviewPhoto.width / reviewPhoto.height;
  const frameStyle: CSSProperties = {
    maxWidth: 440 * aspectRatio,
    marginInline: 'auto', width: '100%', borderRadius: 12, overflow: 'hidden',
    border: '1px solid #E3EAE6', boxSizing: 'border-box',
  };

  return (
    <section aria-label="Xem lại ảnh và kết quả thử đồ AI" style={cardStyle}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <h2
          ref={reviewHeadingRef}
          tabIndex={-1}
          style={{ fontSize: 18, fontWeight: 700, margin: 0, scrollMarginBlockStart: 12, color: '#1E242B' }}
        >
          {devicePhoto ? 'Xem lại ảnh đã chọn' : 'Xem lại ảnh đã chụp'}
        </h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {devicePhoto ? (
            <button
              type="button"
              style={btnBase}
              onClick={() => pickerRef.current?.click()}
              disabled={phase !== null || pending}
            >
              <Feather name="upload" size={14} color="#1E242B" />
              <span>Chọn lại ảnh</span>
            </button>
          ) : (
            <button
              type="button"
              style={btnBase}
              onClick={retakePhoto}
              disabled={phase !== null || pending}
            >
              <Feather name="refresh-cw" size={14} color="#1E242B" />
              <span>Chụp lại</span>
            </button>
          )}
          <button
            type="button"
            style={btnBase}
            onClick={discardPhoto}
            disabled={phase !== null || pending}
          >
            <Feather name="trash-2" size={14} color="#1E242B" />
            <span>Bỏ ảnh</span>
          </button>
          <a style={downloadLink} href={reviewPhoto.url} download={reviewPhoto.fileName}>
            <Feather name="download" size={14} color="#1E242B" />
            <span>{devicePhoto ? 'Tải ảnh sẽ gửi' : 'Tải JPEG gốc'}</span>
          </a>
        </div>
      </div>

      {compact && result ? (
        <div style={{ marginTop: 12 }}>
          <TryOnPhotoPager before={reviewPhoto.url} after={result}
            showOriginal={originalFor === result} setShowOriginal={(value) => setOriginalFor(value ? result : '')}
            height={Math.min(380, Math.round(height * 0.42))}
            onResultLoad={() => progress.finish('completed')} onResultError={() => progress.finish('failed')} />
          <a href={result} download="tryon-result.png">Tải kết quả PNG</a>
        </div>
      ) : (
      <div style={compareGrid}>
        <figure style={photoFigure}>
          <div style={frameStyle}>
            <div style={{ ...photoStyle, aspectRatio }}>
              <img src={reviewPhoto.url} alt="Ảnh người sẽ gửi" style={photoContentStyle} />
            </div>
          </div>
          <figcaption style={{ fontSize: 12, color: '#64706A', marginTop: 6 }}>
            Ảnh gốc · {reviewPhoto.width} × {reviewPhoto.height} px
          </figcaption>
        </figure>
        {!compact && (result || progress.run) ? (
          <figure style={photoFigure}>
            <div style={frameStyle}>
              <div style={{ ...photoStyle, aspectRatio }}>
                {result ? <img src={result} alt="Kết quả thử áo AI"
                  style={photoContentStyle}
                  onLoad={() => progress.finish('completed')} onError={() => progress.finish('failed')} /> : null}
              </div>
              {progress.run ? <TryOnProgress key={progress.run.started} run={progress.run} /> : null}
            </div>
            <figcaption style={{ fontSize: 12, color: '#0E8A44', fontWeight: 600, marginTop: 6 }}>
              Kết quả thử đồ AI
              {result ? <a href={result} download="tryon-result.png" style={{ marginLeft: 12, color: 'inherit' }}>
                Tải kết quả PNG
              </a> : null}
            </figcaption>
          </figure>
        ) : null}
      </div>
      )}
      {compact && progress.run ? <TryOnProgress key={progress.run.started} run={progress.run} /> : null}

      {Math.min(reviewPhoto.width, reviewPhoto.height) < 720 ? (
        <p style={{ fontSize: 12, color: '#B4690E', margin: '8px 0 0' }}>
          Độ phân giải ảnh thấp. Ảnh có cạnh ngắn từ 720 px thường dễ thấy chi tiết hơn.
        </p>
      ) : null}
      {devicePhoto && framing?.url === devicePhoto.url && framing.valid === false ? (
        <p role="status" style={{ fontSize: 12, color: '#B4690E', margin: '6px 0 0' }}>
          Có thể thiếu vai hoặc thân trên. Hãy cân nhắc chọn ảnh thấy rõ từ đầu đến hông.
        </p>
      ) : null}
    </section>
  );
}
