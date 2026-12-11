import { Asset } from 'expo-asset';
import React, { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useApp } from '../../state/AppContext';
import { LiveTryOnCapture } from './LiveTryOnCapture.web';
import {
  type CameraMetrics, type CameraSettings, type CameraStatus, type Facing, type Renderer, openCamera,
} from './liveTryOnCamera.web';
import { type Calibration, defaultCalibration } from './liveTryOnOverlay.web';

const shirtModule = require('../../../assets/live-try-on-shirt.png');
const statuses = {
  idle: 'Bật camera và đứng sao cho thấy cả hai vai và hai hông.',
  opening: 'Đang mở camera…',
  loading: 'Đang tải MediaPipe Pose Lite…',
  searching: 'Đang tìm tư thế…',
  tracked: 'Đang theo dõi vai và hông.',
  holding: 'Tạm mất tư thế, đang giữ vị trí áo.',
  low: 'Điểm neo chưa đủ rõ. Hãy đứng chính diện và lùi lại nếu cần.',
  missing: 'Chưa thấy cơ thể trong khung hình.',
};
const rows: { key: keyof Calibration; label: string; min: number; max: number; step: number }[] = [
  { key: 'offsetX', label: 'Dịch ngang', min: -0.5, max: 0.5, step: 0.01 },
  { key: 'offsetY', label: 'Dịch dọc', min: -0.5, max: 0.5, step: 0.01 },
  { key: 'width', label: 'Độ rộng áo', min: 0.6, max: 1.7, step: 0.01 },
  { key: 'length', label: 'Độ dài áo', min: 0.6, max: 1.7, step: 0.01 },
  { key: 'collarOffset', label: 'Dịch cổ áo (C2)', min: -0.12, max: 0.12, step: 0.01 },
  { key: 'shoulderFit', label: 'Độ ôm vai (C2)', min: 0.8, max: 1.2, step: 0.01 },
  { key: 'confidence', label: 'Ngưỡng điểm neo', min: 0.2, max: 0.95, step: 0.01 },
  { key: 'holdMs', label: 'Giữ pose (ms)', min: 0, max: 1500, step: 50 },
];

const scrollArea: CSSProperties = {
  flex: 1, minHeight: 0, width: '100%', overflowY: 'auto', overflowX: 'hidden', overscrollBehaviorY: 'contain',
};
const section: CSSProperties = {
  boxSizing: 'border-box', margin: '0 auto', width: '100%', maxWidth: 980, padding: '20px clamp(12px, 4vw, 32px) 36px',
  color: '#183028', fontFamily: 'system-ui, sans-serif',
};
const toolbar: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '12px 0' };
const button: CSSProperties = {
  border: '1px solid #b3c8bd', borderRadius: 8, backgroundColor: '#fff', color: '#183028',
  minHeight: 42, padding: '7px 12px', font: 'inherit', cursor: 'pointer',
};
const primary: CSSProperties = { ...button, backgroundColor: '#185441', color: '#fff', borderColor: '#185441' };
const preview: CSSProperties = {
  position: 'relative', height: 'clamp(245px, 54svh, 560px)', overflow: 'hidden', backgroundColor: '#14211c',
  borderRadius: 14, isolation: 'isolate', scrollMarginBlockStart: 12,
};
const layer: CSSProperties = {
  position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 50%',
};

/** Hiển thị số đo bằng một chữ số thập phân và giữ N/A cho dữ liệu không có. */
function metric(value: number | null | undefined): string {
  return value == null ? '—' : value.toFixed(1);
}

/** Trình bày các phép đo camera, inference và lệnh vẽ Canvas. */
function MetricsPanel({ metrics }: { metrics: CameraMetrics | null }) {
  const benchmark = metrics?.benchmark;
  const tracking = benchmark?.tracking;
  const overlay = benchmark?.trackingToOverlay;
  return (
    <div style={{ fontSize: 14 }}>
      <p>
        Camera (preview) {metric(metrics?.cameraFps)} FPS · Tracking {metric(metrics?.updateRate)} Hz ·
        {' '}Vẽ áo {metric(metrics?.overlayRate)} FPS · Frame bỏ qua {metrics?.skipped ?? '—'}
      </p>
      <p>
        Delegate {metrics?.delegate ?? '—'} · Độ rõ vai/hông
        {' '}{metrics ? Math.round(metrics.visibility * 100) + '%' : '—'} · Inference
        {' '}{metric(metrics?.inference)} ms · Vẽ Canvas {metric(metrics?.render)} ms
      </p>
      <p>
        {tracking ? 'Phiên đo 60 giây' : `Đang thu mẫu · ${Math.floor(metrics?.seconds ?? 0)}/60 giây`}
        <br />Inference P50 / P95 {metric(tracking?.p50)} / {metric(tracking?.p95)} ms ({tracking?.samples ?? 0} mẫu)
        <br />Tracking → vẽ áo P50 / P95 {metric(overlay?.p50)} / {metric(overlay?.p95)} ms ({overlay?.samples ?? 0} mẫu)
      </p>
      {benchmark ? (
        <p>
          {metrics.renderer} · Trung bình 60 giây · Camera {metric(benchmark.cameraFps)} FPS ·
          {' '}Tracking {metric(benchmark.updateRate)} Hz · Vẽ áo {metric(benchmark.overlayRate)} FPS ·
          {' '}Frame bỏ qua {benchmark.skipped ?? '—'}
          <br />Vẽ Canvas P50 / P95 {metric(benchmark.rendering.p50)} / {metric(benchmark.rendering.p95)} ms
          {metrics.renderer === 'C2' ? (
            <>
              <br />Mesh {benchmark.meshFrames} frame · Fallback C1 {benchmark.fallbackFrames} frame
              {metrics.forearmOcclusion ? ` · Che tay ${benchmark.forearmFrames} frame` : null}
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/** Hiển thị thử áo qua camera trong Expo Web và quản lý vòng đời phiên khi chuyển trang. */
export function LiveTryOnScreen({ onBack }: { onBack: () => void }) {
  const { user } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const settings = useRef<CameraSettings>({
    ...defaultCalibration, garment: true, skeleton: false, renderer: 'C2', forearmOcclusion: false,
  });
  const [calibration, setCalibration] = useState(defaultCalibration);
  const [garment, setGarment] = useState(true);
  const [skeleton, setSkeleton] = useState(false);
  const [mirror, setMirror] = useState(true);
  const [facing, setFacing] = useState<Facing>('user');
  const [canSwitch, setCanSwitch] = useState(false);
  const [status, setStatus] = useState<CameraStatus | 'idle' | 'opening'>('idle');
  const [error, setError] = useState('');
  const [metrics, setMetrics] = useState<CameraMetrics | null>(null);
  const [showMetrics, setShowMetrics] = useState(false);
  const [trackSize, setTrackSize] = useState('');
  const [videoSize, setVideoSize] = useState('');
  const [renderer, setRenderer] = useState<Renderer>('C2');
  const [forearmOcclusion, setForearmOcclusion] = useState(false);

  useEffect(() => {
    settings.current = { ...calibration, garment, skeleton, renderer, forearmOcclusion };
  }, [calibration, garment, skeleton, renderer, forearmOcclusion]);

  useEffect(() => {
    const onPageHide = () => {
      stopRef.current?.();
      stopRef.current = null;
      setStatus('idle');
      setCanSwitch(false);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      stopRef.current?.();
    };
  }, []);

  /** Dừng preview và giữ lại số đo gần nhất để đọc sau phiên. */
  function stop() {
    stopRef.current?.();
    stopRef.current = null;
    setStatus('idle');
    setCanSwitch(false);
  }

  /** Đưa người dùng về khung camera và giữ điểm bắt đầu điều hướng bằng bàn phím. */
  function returnToCamera() {
    const target = previewRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }

  /** Tạo phiên mới, đặt lại gương dựa trên hướng camera thực tế. */
  function start(nextFacing: Facing, exactFacing = false) {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    stop();
    setError('');
    setStatus('opening');
    setMetrics(null);
    setTrackSize('');
    setVideoSize('');
    const image = new window.Image();
    image.onerror = () => {
      setError('Không tải được ảnh áo mẫu. Hãy thử mở lại màn hình.');
    };
    image.src = Asset.fromModule(shirtModule).uri;
    stopRef.current = openCamera({
      video, canvas, image, facing: nextFacing, exactFacing,
      settings: () => settings.current,
      onCamera: (actualFacing, { width, height }) => {
        if (width && height) setTrackSize(`${width} × ${height}`);
        setFacing(actualFacing);
        setMirror(actualFacing === 'user');
        setStatus('loading');
      },
      onVideoSize: (width, height) => setVideoSize(`${width} × ${height}`),
      onSwitchAvailable: setCanSwitch,
      onStatus: setStatus,
      onMetrics: setMetrics,
      onError: (message) => {
        stop();
        setError(message);
      },
    });
  }

  // Cùng kích thước gốc, cover và mirror để video và Canvas được crop giống nhau.
  const frameLayer = { ...layer, transform: mirror ? 'scaleX(-1)' : 'none' };
  const active = status !== 'idle';
  return (
    <section style={scrollArea} aria-label="Thử áo qua camera" tabIndex={0}>
      <div style={section}>
        <button style={button} onClick={onBack}>‹ Try-On Studio</button>
        <h1 style={{ fontSize: 'clamp(24px, 4vw, 38px)', margin: '12px 0 4px' }}>Thử áo qua camera</h1>
        <p>Camera hiển thị áo mẫu trên thiết bị. Để tạo ảnh với món trong cửa hàng, chụp hoặc chọn ảnh rồi xác nhận gửi xử lý.</p>
        <div ref={previewRef} style={preview} role="group" aria-label="Khung camera" tabIndex={-1}>
          <video ref={videoRef} muted playsInline style={frameLayer} aria-label="Video camera" />
          <canvas ref={canvasRef} style={{ ...frameLayer, pointerEvents: 'none' }} aria-hidden="true" />
          {!active ? (
            <p style={{ position: 'absolute', inset: '42% 12px auto', margin: 0, textAlign: 'center', color: '#f1f8f2' }}>
              Bật camera để thử áo
            </p>
          ) : null}
        </div>
        <div style={toolbar} role="group" aria-label="Điều khiển camera">
          {active
            ? <button style={primary} onClick={stop}>Tắt camera</button>
            : <button style={primary} onClick={() => start('user')}>Bật camera</button>}
          {canSwitch ? (
            <button style={button} onClick={() => start(facing === 'user' ? 'environment' : 'user', true)}>
              Dùng camera {facing === 'user' ? 'sau' : 'trước'}
            </button>
          ) : null}
          <button style={button} aria-pressed={skeleton} onClick={() => setSkeleton(!skeleton)}>
            {skeleton ? 'Ẩn khung xương' : 'Hiện khung xương'}
          </button>
          <button style={button} aria-pressed={garment} onClick={() => setGarment(!garment)}>
            {garment ? 'Ẩn áo' : 'Hiện áo'}
          </button>
          <button style={button} aria-pressed={mirror} onClick={() => setMirror(!mirror)}>Lật gương</button>
          <button style={button} aria-expanded={showMetrics} onClick={() => setShowMetrics(!showMetrics)}>
            {showMetrics ? 'Ẩn số đo' : 'Hiện số đo'}
          </button>
        </div>
        <p role={error ? 'alert' : 'status'} style={{ margin: '12px 0', color: error ? '#9a2929' : '#325649' }}>
          {error || statuses[status]}
        </p>
        {active && (trackSize || videoSize) ? (
          <p>Camera báo {trackSize || '—'} · Khung video {videoSize || '—'} px</p>
        ) : null}
        {showMetrics ? <MetricsPanel metrics={metrics} /> : null}
        <LiveTryOnCapture key={user?.id ?? 'guest'} signedIn={user?.role === 'CUSTOMER'} videoRef={videoRef}
          mirror={mirror} canCapture={status === 'tracked'} onReturnToCamera={returnToCamera} />
        <details>
          <summary style={{ cursor: 'pointer' }}>Hiệu chỉnh áo và tracking</summary>
          <div style={toolbar} role="group" aria-label="So sánh renderer">
            <button style={button} aria-pressed={renderer === 'C1'} onClick={() => setRenderer('C1')}>C1</button>
            <button style={button} aria-pressed={renderer === 'C2'} onClick={() => setRenderer('C2')}>C2</button>
            <label>
              <input
                type="checkbox" checked={renderer === 'C2' && forearmOcclusion} disabled={renderer === 'C1'}
                onChange={(event) => setForearmOcclusion(event.currentTarget.checked)}
              />
              Che cẳng tay (thử nghiệm)
            </label>
          </div>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', margin: '12px 0' }}>
            {rows.map(({ key, label, min, max, step }) => (
              <label key={key}>
                {label} <output>{calibration[key]}</output>
                <input
                  style={{ display: 'block', width: '100%', accentColor: '#185441' }}
                  type="range" min={min} max={max} step={step} value={calibration[key]}
                  onChange={(event) => {
                    const value = event.currentTarget.valueAsNumber;
                    setCalibration((previous) => ({ ...previous, [key]: value }));
                  }}
                />
              </label>
            ))}
          </div>
          <button style={button} onClick={() => setCalibration(defaultCalibration)}>Đặt lại hiệu chỉnh</button>
        </details>
      </div>
    </section>
  );
}
