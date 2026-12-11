import React, { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { fashionApi, resolveApiMediaUrl } from '../../api/client';
import type { Product, TryOnConfig, TryOnJob } from '../../types/api';
import { captureTryOnFrame } from './liveTryOnCaptureFrame.web';
import { checkPersonFraming, preparePersonPhoto, type PersonPhoto } from './liveTryOnPersonPhoto.web';

const panel: CSSProperties = {
  border: '1px solid #b3c8bd', borderRadius: 12, padding: 12, margin: '16px 0',
  backgroundColor: '#fff',
};
const tools: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '10px 0' };
const action: CSSProperties = {
  border: '1px solid #b3c8bd', borderRadius: 8, padding: '8px 12px', minHeight: 42, font: 'inherit',
};
const downloadAction: CSSProperties = {
  ...action, boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center',
  color: '#183028', textDecoration: 'none',
};
const photoStyle: CSSProperties = { display: 'block', maxWidth: '100%', maxHeight: 380, objectFit: 'contain' };
const photoFigure: CSSProperties = { margin: 0, maxWidth: '100%', minWidth: 0 };
const jobLabels = {
  queued: 'Đã vào hàng đợi.',
  processing: 'Worker đang xử lý ảnh.',
  completed: 'Đã nhận kết quả từ worker.',
  failed: 'Worker xử lý thất bại.',
};

type Capture = PersonPhoto & { source: 'camera' | 'device'; url: string };
type CapturePhase = 'capture' | 'prepare' | 'upload' | 'poll';

interface LiveCaptureProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  mirror: boolean;
  canCapture: boolean;
  signedIn: boolean;
  onReturnToCamera: () => void;
}

/** Theo dõi job hiện có trong giới hạn một lượt chờ, dừng khi người dùng rời màn hình. */
async function pollCaptureJob(
  initial: TryOnJob,
  signal: AbortSignal,
  onUpdate: (job: TryOnJob) => void,
): Promise<TryOnJob | undefined> {
  const deadline = performance.now() + 270_000;
  let current = initial;
  while (!signal.aborted) {
    onUpdate(current);
    if (current.status === 'failed' || current.status === 'completed') return current;
    if (performance.now() >= deadline) {
      throw new Error('Job vẫn đang xử lý. Bạn có thể kiểm tra lại mà không gửi thêm ảnh.');
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
    if (!signal.aborted) current = await fashionApi.getTryOnJob(current.id);
  }
  return undefined;
}

/** Cho xem lại ảnh từ camera hoặc thiết bị trước khi gửi qua API Try-On hiện có. */
export function LiveTryOnCapture({ videoRef, mirror, canCapture, signedIn, onReturnToCamera }: LiveCaptureProps) {
  const [photo, setPhoto] = useState<Capture | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [config, setConfig] = useState<TryOnConfig | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [variantId, setVariantId] = useState('');
  const [consent, setConsent] = useState(false);
  const [job, setJob] = useState<TryOnJob | null>(null);
  const [result, setResult] = useState('');
  const [phase, setPhase] = useState<CapturePhase | null>(null);
  const [error, setError] = useState('');
  const [framing, setFraming] = useState<{ url: string; valid: boolean | null } | null>(null);
  const operation = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const lastReviewedUrl = useRef<string | null>(null);
  const fashn = config?.provider === 'fashn-colab-dev';
  const offline = fashn && !config?.workerReady;
  const assets = config?.flatLayVariants;
  const productIds = [...new Set(assets?.map((item) => item.productId))].join(',');
  const choices = products.map((item) => ({ ...item, variants: item.variants.filter((variant) => !fashn ||
    assets?.some((entry) => entry.productId === item.id && entry.variantId === variant.id &&
      item.images.some((image) => image.id === entry.imageId))) })).filter((item) => item.variants.length > 0);
  // Chọn sẵn biến thể đầu tiên đã duyệt khi người dùng chưa chọn trang phục.
  const selectedVariantId = variantId || (fashn ? choices[0]?.variants[0]?.id ?? '' : '');
  const product = choices.find((item) => item.variants.some((variant) => variant.id === selectedVariantId));
  const asset = assets?.find((item) => item.variantId === selectedVariantId && item.productId === product?.id);
  const garmentImage = fashn ? product?.images.find((item) => item.id === asset?.imageId) : product?.images[0];
  const pending = job?.status === 'queued' || job?.status === 'processing';
  const reviewPhoto = showReview ? photo : null;
  const devicePhoto = reviewPhoto?.source === 'device' ? reviewPhoto : null;

  useEffect(() => {
    let active = true;
    void fashionApi.getTryOnConfig().then((next) => {
      if (active) setConfig(next);
    }).catch(() => {
      if (active) setError('Không đọc được cấu hình thử đồ AI.');
    });
    return () => { active = false; };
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
    return () => { active = false; clearTimeout(timer); };
  }, [fashn]);

  useEffect(() => {
    if (!config?.enabled) return;
    let active = true;
    const catalog = fashn ? Promise.allSettled(productIds ? productIds.split(',').map((id) => fashionApi.getProduct(id)) : [])
      .then((results) => results.flatMap((item) => item.status === 'fulfilled' ? [item.value] : [])) :
      fashionApi.listProducts({ q: 'áo thun', pageSize: 20 }).then(({ items }) => items);
    void catalog.then((items) => {
      if (active) setProducts(items.filter((item) => item.images.length && item.variants.length));
    }).catch(() => {
      if (active) setError('Không tải được danh sách áo thun từ catalog.');
    });
    return () => { active = false; };
  }, [config?.enabled, fashn, productIds]);

  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => () => { if (result) URL.revokeObjectURL(result); }, [result]);

  useEffect(() => {
    const heading = reviewHeading.current;
    if (!reviewPhoto || !heading || lastReviewedUrl.current === reviewPhoto.url) return;
    lastReviewedUrl.current = reviewPhoto.url;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [reviewPhoto]);

  useEffect(() => {
    if (!devicePhoto) return;
    const controller = new AbortController();
    const { signal } = controller;
    void checkPersonFraming(devicePhoto.blob, signal).catch(() => null).then((valid) => {
      if (!signal.aborted) setFraming({ url: devicePhoto.url, valid });
    });
    return () => controller.abort();
  }, [devicePhoto]);

  /** Chặn thao tác trùng và bỏ qua phản hồi khi màn hình đã đóng hoặc đổi tài khoản. */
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
        setError(failure instanceof Error ? failure.message : 'Không thể hoàn tất thao tác thử đồ.');
      }
    } finally {
      operation.current = null;
      if (!signal.aborted) setPhase(null);
    }
  }

  /** Đưa ảnh mới vào vùng review và yêu cầu consent mới cho đúng blob. */
  function review(input: PersonPhoto, source: Capture['source']) {
    setPhoto({ ...input, source, url: URL.createObjectURL(input.blob) });
    setShowReview(true);
    setConsent(false);
    setJob(null);
    setResult('');
  }

  /** Chụp ảnh sau khi pose thấy thân trên, giữ JPEG trong trình duyệt đến khi xác nhận. */
  async function takePhoto() {
    const video = videoRef.current;
    if (!video || !canCapture) return;
    await run('capture', async (signal) => {
      const input = await captureTryOnFrame(video, mirror);
      if (!signal.aborted) review(input, 'camera');
    });
  }

  /** Chuẩn bị ảnh cục bộ, giữ ảnh đang xem nếu file mới không hợp lệ. */
  async function choosePhoto(file: File) {
    await run('prepare', async (signal) => {
      const input = await preparePersonPhoto(file);
      if (!signal.aborted) review(input, 'device');
    });
  }

  /** Quay lại camera và yêu cầu xác nhận lại sau khi có ảnh mới. */
  function retakePhoto() {
    if (operation.current || pending) return;
    setShowReview(false);
    setConsent(false);
    setJob(null);
    setResult('');
    setError('');
    onReturnToCamera();
  }

  /** Bỏ ảnh hiện tại để lifecycle của preview thu hồi URL nội bộ. */
  function discardPhoto() {
    if (operation.current || pending) return;
    setPhoto(null);
    setShowReview(false);
    setConsent(false);
    setJob(null);
    setResult('');
    setError('');
    onReturnToCamera();
  }

  /** Thăm dò job đang có, chỉ tải ảnh kết quả sau khi server báo hoàn tất. */
  async function followJob(initial: TryOnJob, signal: AbortSignal) {
    setPhase('poll');
    const completed = await pollCaptureJob(initial, signal, setJob);
    if (signal.aborted || completed?.status !== 'completed') return;

    const path = completed.resultUrls?.[0];
    const basePath = `/api/v1/tryon/jobs/${completed.id}/result`;
    if (path !== basePath && path !== `${basePath}/0` && path !== `${basePath}/1`) {
      throw new Error('Job hoàn tất nhưng đường dẫn ảnh kết quả không hợp lệ.');
    }
    const url = await fashionApi.loadAuthorizedImageUri(path);
    if (signal.aborted) URL.revokeObjectURL(url);
    else setResult(url);
  }

  /** Upload sau xác nhận và dùng khóa ảnh trả về để tạo job cho đúng biến thể đã chọn. */
  async function submitConfirmedPhoto() {
    if (!reviewPhoto || !consent || !signedIn || !config?.enabled || !product || pending || offline ||
        (fashn && (!asset || !garmentImage))) return;
    await run('upload', async (signal) => {
      setJob(null);
      setResult('');
      const upload = await fashionApi.uploadTryOnPerson(
        { blob: reviewPhoto.blob, fileName: reviewPhoto.fileName, mimeType: reviewPhoto.blob.type },
        true,
      );
      if (signal.aborted) return;
      const created = await fashionApi.createTryOnJob({
        personImageKey: upload.key,
        productId: product.id,
        variantId: selectedVariantId,
        garmentType: asset?.category === 'bottoms' ? 'lower_body' : 'upper_body',
        aspectRatio: '3:4',
      });
      if (!signal.aborted) await followJob(created, signal);
    });
  }

  return (
    <section aria-label="Ảnh người thử áo AI" style={panel}>
      {offline ? <p role="status">AI Worker Offline. Hãy chạy START_NAMZIO_WORKER trên Colab T4.</p> : null}
      {fashn && !choices.length ? <p>Chưa có ảnh flat-lay khả dụng. Hãy xác nhận ảnh cho biến thể trong cấu hình dev.</p> : null}
      <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void choosePhoto(file);
        }} />
      {reviewPhoto ? (
        <>
          <h2 ref={reviewHeading} tabIndex={-1} style={{ fontSize: 20, margin: 0, scrollMarginBlockStart: 12 }}>
            {devicePhoto ? 'Xem lại ảnh đã chọn' : 'Xem lại ảnh đã chụp'}
          </h2>
          <div style={tools}>
            {devicePhoto ? (
              <button style={action} onClick={() => picker.current?.click()} disabled={phase !== null || pending}>Chọn lại ảnh</button>
            ) : (
              <button style={action} onClick={retakePhoto} disabled={phase !== null || pending}>Chụp lại</button>
            )}
            <button style={action} onClick={discardPhoto} disabled={phase !== null || pending}>Bỏ ảnh</button>
            <a style={downloadAction} href={reviewPhoto.url} download={reviewPhoto.fileName}>
              {devicePhoto ? 'Tải ảnh sẽ gửi' : 'Tải JPEG gốc'}
            </a>
          </div>
          <div style={tools}>
            <figure style={photoFigure}>
              <img src={reviewPhoto.url} alt="Ảnh người sẽ gửi" style={photoStyle} />
              <figcaption>Ảnh sẽ gửi · {reviewPhoto.width} × {reviewPhoto.height} px</figcaption>
            </figure>
            {result ? (
              <figure style={photoFigure}>
                <img src={result} alt="Kết quả thử áo AI" style={photoStyle} />
                <figcaption>Kết quả thử áo</figcaption>
              </figure>
            ) : null}
          </div>
          {Math.min(reviewPhoto.width, reviewPhoto.height) < 720 ? (
            <p>Độ phân giải ảnh thấp. Ảnh có cạnh ngắn từ 720 px thường dễ thấy chi tiết hơn.</p>
          ) : null}
          {devicePhoto ? (
            <p role="status">
              {framing?.url !== devicePhoto.url ? 'Chưa có kết quả kiểm tra khung hình. Hãy tự kiểm tra ảnh thấy rõ hai vai và thân trên.' :
                framing.valid === null ? 'Không đánh giá được khung hình tự động. Hãy tự kiểm tra hai vai và thân trên.' :
                !framing.valid ? 'Có thể thiếu vai hoặc thân trên. Hãy cân nhắc chọn ảnh thấy rõ từ đầu đến hông.' : ''}
            </p>
          ) : null}
          {config?.enabled && signedIn ? (
            <>
              <label>
                {fashn ? 'Trang phục gửi cho AI' : 'Áo gửi cho AI'}{' '}
                <select value={product ? selectedVariantId : ''} disabled={phase !== null || pending || !!result} onChange={(event) => setVariantId(event.currentTarget.value)}>
                  <option value="">{fashn ? 'Chọn áo hoặc quần flat-lay' : 'Chọn áo thun từ catalog'}</option>
                  {choices.map((item) => (
                    <optgroup key={item.id} label={item.name}>
                      {item.variants.map((variant) => (
                        <option key={variant.id} value={variant.id}>{variant.color} · {variant.size}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              {garmentImage ? (
                <img src={resolveApiMediaUrl(garmentImage.url)} alt={product?.name ?? 'Trang phục'}
                  style={{ display: 'block', width: 80, height: 80, objectFit: 'contain', marginTop: 8 }} />
              ) : null}
              {fashn && choices.length > 0 && !product ? <p>Biến thể đã chọn không còn khả dụng. Hãy chọn trang phục khác.</p> : null}
              {!job || job.status === 'failed' ? (
                <div style={tools}>
                  <label>
                    <input type="checkbox" checked={consent} disabled={phase !== null}
                      onChange={(event) => setConsent(event.currentTarget.checked)} />
                    {' '}{fashn ? 'Đồng ý gửi ảnh đang xem sang Google Colab để xử lý tạm thời.' : 'Đồng ý gửi ảnh gốc để xử lý tạm thời.'}
                  </label>
                  <button style={action} disabled={!consent || !product || phase !== null || offline || (fashn && !garmentImage)}
                    onClick={() => void submitConfirmedPhoto()}>
                    {job?.status === 'failed' ? 'Xác nhận và gửi lại' : 'Xác nhận và gửi ảnh'}
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <p>{config?.enabled ? 'Đăng nhập để gửi ảnh thử áo AI.' : 'Dịch vụ thử áo AI hiện chưa bật.'}</p>
          )}
        </>
      ) : (
        <>
          <div style={tools}>
            <button style={action} disabled={!canCapture || phase !== null || pending} onClick={() => void takePhoto()}>
              Chụp thử áo AI
            </button>
            <button style={action} disabled={phase !== null || pending} onClick={() => picker.current?.click()}>
              Tải ảnh người từ thiết bị
            </button>
            {photo ? (
              <button style={action} disabled={phase !== null || pending} onClick={discardPhoto}>Bỏ ảnh</button>
            ) : null}
          </div>
          {!canCapture ? <p>Bật camera và đứng sao cho thấy cả hai vai và thân trên để chụp.</p> : null}
        </>
      )}
      {phase === 'capture' || phase === 'prepare' || phase === 'upload' || job ? (
        <p role="status">
          {phase === 'capture' ? 'Đang chụp ảnh…' : phase === 'prepare' ? 'Đang chuẩn bị ảnh…' :
            phase === 'upload' ? 'Đang tải ảnh lên…' : job && jobLabels[job.status]}
        </p>
      ) : null}
      {error || job?.errorMessage ? <p role="alert">{error || job?.errorMessage}</p> : null}
      {job && phase === null && !result && (pending || job.status === 'completed') ? (
        <button style={action} onClick={() => void run('poll', (signal) => followJob(job, signal))}>Kiểm tra lại</button>
      ) : null}
    </section>
  );
}
