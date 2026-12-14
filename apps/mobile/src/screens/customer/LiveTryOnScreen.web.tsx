import { Feather } from '@expo/vector-icons';
import { Asset } from 'expo-asset';
import React, { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useApp } from '../../state/AppContext';
import { TryOnAiSection, TryOnReviewSection, useLiveTryOnCapture } from './LiveTryOnCapture.web';
import {
  type CameraMetrics,
  type CameraSettings,
  type CameraStatus,
  type Facing,
  type Renderer,
  openCamera,
} from './liveTryOnCamera.web';
import { type Calibration, defaultCalibration } from './liveTryOnOverlay.web';
import { isTryOnFrameReady } from './liveTryOnCaptureFrame.web';
import { TryOnCameraControls, TryOnCountdownOverlay } from './TryOnCameraControls';
import { useCaptureCountdown } from './useCaptureCountdown';

const shirtModule = require('../../../assets/live-try-on-shirt.png');
const statuses = {
  idle: 'Camera đang tắt',
  opening: 'Đang mở camera…',
  loading: 'Đang tải Pose Lite…',
  searching: 'Đang tìm tư thế…',
  tracked: 'Đã nhận diện vai & hông',
  holding: 'Đang giữ vị trí áo',
  low: 'Điểm neo chưa rõ',
  missing: 'Chưa thấy người trong khung',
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
  flex: 1,
  minHeight: 0,
  width: '100%',
  overflowY: 'auto',
  overflowX: 'hidden',
  overscrollBehaviorY: 'contain',
};

const workspaceContainer: CSSProperties = {
  boxSizing: 'border-box',
  margin: '0 auto',
  width: '100%',
  maxWidth: 1440,
  padding: '12px clamp(12px, 2vw, 24px) 28px',
  color: '#1E242B',
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

const headerRow: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 10,
  marginBottom: 12,
};

const btnBase: CSSProperties = {
  border: '1px solid #C9D6CF',
  borderRadius: 12,
  backgroundColor: '#FFFFFF',
  color: '#1E242B',
  minHeight: 42,
  height: 42,
  padding: '0 14px',
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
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
  color: '#FFFFFF',
  borderColor: '#0E8A44',
};

const btnActiveChip: CSSProperties = {
  ...btnBase,
  minHeight: 38,
  height: 38,
  fontSize: 12,
  borderColor: '#0E8A44',
  backgroundColor: '#E6F5EC',
  color: '#0E8A44',
};

const btnChip: CSSProperties = {
  ...btnBase,
  minHeight: 38,
  height: 38,
  fontSize: 12,
};

const controlPanelCard: CSSProperties = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E3EAE6',
  borderRadius: 16,
  padding: 16,
  boxShadow: '0 4px 16px rgba(14, 42, 26, 0.05)',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  boxSizing: 'border-box',
  minWidth: 0,
};

const sectionHeading: CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: 0.6,
  color: '#64706A',
  textTransform: 'uppercase',
  margin: '0 0 8px 0',
};

const dividerStyle: CSSProperties = {
  height: 1,
  backgroundColor: '#E3EAE6',
  width: '100%',
};

// Dùng objectFit: 'contain' cho cả video và canvas để không crop mất vai/tay/thân người và khớp chính xác khi resize/letterbox.
const frameLayerBase: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  objectFit: 'contain',
  objectPosition: '50% 50%',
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
    <div
      style={{
        fontSize: 13,
        backgroundColor: '#FFFFFF',
        border: '1px solid #E3EAE6',
        borderRadius: 14,
        padding: '12px 16px',
        marginTop: 14,
        lineHeight: 1.5,
      }}
    >
      <p style={{ margin: '0 0 4px' }}>
        Camera (preview) {metric(metrics?.cameraFps)} FPS · Tracking {metric(metrics?.updateRate)} Hz ·
        {' '}Vẽ áo {metric(metrics?.overlayRate)} FPS · Frame bỏ qua {metrics?.skipped ?? '—'}
      </p>
      <p style={{ margin: '0 0 4px' }}>
        Delegate {metrics?.delegate ?? '—'} · Độ rõ vai/hông
        {' '}{metrics ? Math.round(metrics.visibility * 100) + '%' : '—'} · Inference
        {' '}{metric(metrics?.inference)} ms · Vẽ Canvas {metric(metrics?.render)} ms
      </p>
      <p style={{ margin: 0 }}>
        {tracking ? 'Phiên đo 60 giây' : `Đang thu mẫu · ${Math.floor(metrics?.seconds ?? 0)}/60 giây`}
        <br />Inference P50 / P95 {metric(tracking?.p50)} / {metric(tracking?.p95)} ms ({tracking?.samples ?? 0} mẫu)
        <br />Tracking → vẽ áo P50 / P95 {metric(overlay?.p50)} / {metric(overlay?.p95)} ms ({overlay?.samples ?? 0} mẫu)
      </p>
      {benchmark ? (
        <p style={{ margin: '6px 0 0' }}>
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

/**
 * Màn hình Thử đồ qua Camera (UI-REFRESH-01):
 * - Desktop (>= 1024px): Grid 2 cột (Camera lớn bên trái + Control Panel 320px bên phải).
 * - Mobile/Tablet (< 1024px): 1 cột gọn, nút thao tác ngay dưới camera, không tràn ngang.
 */
export function LiveTryOnScreen({ onBack }: { onBack: () => void }) {
  const { user } = useApp();
  const { width } = useWindowDimensions();
  const isDesktop = width >= 1024;
  const isMobile = width < 768;

  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const settings = useRef<CameraSettings>({
    ...defaultCalibration,
    garment: true,
    skeleton: false,
    renderer: 'C2',
    forearmOcclusion: false,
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
  const [frameReady, setFrameReady] = useState(false);

  const capture = useLiveTryOnCapture({
    videoRef,
    mirror,
    canCapture: frameReady,
    signedIn: !!user,
    onReturnToCamera: returnToCamera,
  });
  const canTakePhoto = frameReady && capture.phase === null && !capture.pending;
  const countdown = useCaptureCountdown(canTakePhoto, capture.takePhoto, () => isTryOnFrameReady(videoRef.current));
  const cancelCountdown = countdown.cancel;

  /** Đặt lại trạng thái chụp khi luồng video mất khung hình. */
  function pauseCapture() {
    cancelCountdown();
    setFrameReady(false);
  }

  useEffect(() => {
    settings.current = { ...calibration, garment, skeleton, renderer, forearmOcclusion };
  }, [calibration, garment, skeleton, renderer, forearmOcclusion]);

  useEffect(() => {
    const onPageHide = () => {
      cancelCountdown();
      stopRef.current?.();
      stopRef.current = null;
      setStatus('idle');
      setCanSwitch(false);
      setFrameReady(false);
    };
    const onVisibility = () => { if (document.hidden) cancelCountdown(); };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      stopRef.current?.();
    };
  }, [cancelCountdown]);

  /** Dừng phiên camera hiện tại và hủy lịch chụp đang chờ. */
  function stop() {
    pauseCapture();
    stopRef.current?.();
    stopRef.current = null;
    setStatus('idle');
    setCanSwitch(false);
  }

  function returnToCamera() {
    const target = previewRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }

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
      video,
      canvas,
      image,
      facing: nextFacing,
      exactFacing,
      settings: () => settings.current,
      onCamera: (actualFacing, { width: w, height: h }) => {
        if (w && h) setTrackSize(`${w} × ${h}`);
        setFacing(actualFacing);
        setMirror(actualFacing === 'user');
        setStatus('loading');
      },
      onVideoSize: (w, h) => setVideoSize(`${w} × ${h}`),
      onSwitchAvailable: setCanSwitch,
      onStatus: setStatus,
      onMetrics: setMetrics,
      onError: (message) => {
        stop();
        setError(message);
      },
    });
  }

  const frameLayer: CSSProperties = {
    ...frameLayerBase,
    transform: mirror ? 'scaleX(-1)' : 'none',
  };
  const active = status !== 'idle';
  const cameraReady = active && status !== 'opening';
  const aiReady = Boolean(capture.config?.enabled && !capture.offline);

  const cameraButtons = (
    <div
      role="group"
      aria-label="Điều khiển camera chính"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 8,
      }}
    >
      {active ? (
        <button
          type="button"
          aria-label="Tắt camera"
          style={{ ...btnBase, minHeight: isMobile ? 44 : 42, height: isMobile ? 44 : 42, borderColor: '#DC2626', color: '#DC2626' }}
          onClick={stop}
        >
          <Feather name="video-off" size={15} color="#DC2626" />
          <span>Tắt camera</span>
        </button>
      ) : (
        <button
          type="button"
          aria-label="Bật camera"
          style={{ ...btnPrimary, minHeight: isMobile ? 44 : 42, height: isMobile ? 44 : 42 }}
          onClick={() => start('user')}
        >
          <Feather name="video" size={15} color="#FFFFFF" />
          <span>Bật camera</span>
        </button>
      )}

      <button
        type="button"
        aria-label="Tải ảnh từ thiết bị"
        style={{
          ...btnBase,
          minHeight: isMobile ? 44 : 42,
          height: isMobile ? 44 : 42,
          gridColumn: isMobile || canSwitch ? 'span 2' : undefined,
        }}
        disabled={capture.phase !== null || capture.pending}
        onClick={() => { cancelCountdown(); capture.pickerRef.current?.click(); }}
      >
        <Feather name="upload" size={15} color="#1E242B" />
        <span>Tải ảnh từ thiết bị</span>
      </button>

      {canSwitch ? (
        <button
          type="button"
          aria-label={facing === 'user' ? 'Camera sau' : 'Camera trước'}
          style={{ ...btnBase, minHeight: isMobile ? 44 : 42, height: isMobile ? 44 : 42 }}
          onClick={() => start(facing === 'user' ? 'environment' : 'user', true)}
        >
          <Feather name="refresh-cw" size={15} color="#1E242B" />
          <span>Camera {facing === 'user' ? 'sau' : 'trước'}</span>
        </button>
      ) : null}
      {active ? (
        <div style={{ gridColumn: 'span 2' }}>
          <TryOnCameraControls countdown={countdown} ready={canTakePhoto} />
        </div>
      ) : null}
    </div>
  );

  const cameraHeight = isDesktop
    ? 'clamp(440px, calc(100svh - 210px), 780px)'
    : isMobile
      ? 'clamp(280px, 50svh, 460px)'
      : 'clamp(360px, 52svh, 560px)';

  return (
    <section style={scrollArea} aria-label="Thử áo qua camera" tabIndex={0}>
      <div style={workspaceContainer}>
        {/* Header Workspace gọn */}
        <div style={headerRow}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnBase, minHeight: 38, height: 38 }} onClick={() => { stop(); onBack(); }}>
              <Feather name="chevron-left" size={16} color="#1E242B" />
              <span>Try-On Studio</span>
            </button>
            <h1 style={{ fontSize: 'clamp(18px, 2.4vw, 24px)', margin: 0, fontWeight: 800 }}>
              Thử áo qua camera
            </h1>
          </div>
          {active && (trackSize || videoSize) ? (
            <span
              style={{
                fontSize: 12,
                color: '#64706A',
                backgroundColor: '#EEF3F0',
                padding: '5px 10px',
                borderRadius: 999,
                fontWeight: 600,
              }}
            >
              {trackSize || '—'} · {videoSize || '—'} px
            </span>
          ) : null}
        </div>

        {/* Input file ẩn cho tải ảnh người */}
        <input
          ref={capture.pickerRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void capture.choosePhoto(file);
          }}
        />

        {/* Grid 2 cột trên Desktop (>= 1024px) / 1 cột trên Mobile & Tablet */}
        <div
          style={
            isDesktop
              ? {
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) 320px',
                  gap: 16,
                  alignItems: 'start',
                }
              : {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }
          }
        >
          {/* CỘT TRÁI — CAMERA */}
          <div style={{ minWidth: 0, width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              ref={previewRef}
              role="group"
              aria-label="Khung camera"
              tabIndex={-1}
              style={{
                position: 'relative',
                width: '100%',
                height: cameraHeight,
                overflow: 'hidden',
                backgroundColor: '#121815',
                borderRadius: 16,
                isolation: 'isolate',
                scrollMarginBlockStart: 12,
                border: '1px solid #24332C',
              }}
            >
              <video ref={videoRef} muted playsInline style={frameLayer} aria-label="Video camera"
                onPlaying={() => setFrameReady(isTryOnFrameReady(videoRef.current))}
                onWaiting={pauseCapture} onPause={pauseCapture} onEmptied={pauseCapture} />
              <canvas
                ref={canvasRef}
                style={{ ...frameLayer, pointerEvents: 'none' }}
                aria-hidden="true"
              />
              <TryOnCountdownOverlay remaining={countdown.remaining} />

              {/* Trạng thái camera / lỗi ngắn gọn trên góc khung hình */}
              <div
                role={error ? 'alert' : 'status'}
                style={{
                  position: 'absolute',
                  top: 12,
                  left: 12,
                  maxWidth: 'calc(100% - 24px)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  backgroundColor: error ? 'rgba(220, 38, 38, 0.9)' : 'rgba(18, 24, 21, 0.72)',
                  color: '#FFFFFF',
                  backdropFilter: 'blur(6px)',
                }}
              >
                <Feather
                  name={error ? 'alert-circle' : cameraReady ? 'activity' : 'video-off'}
                  size={13}
                  color="#FFFFFF"
                />
                <span>{error || statuses[status]}</span>
              </div>

              {!active ? (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    padding: 20,
                    textAlign: 'center',
                    pointerEvents: 'none',
                  }}
                >
                  <Feather name="camera" size={28} color="#9FB5AA" />
                  <p style={{ margin: 0, color: '#E8F1EC', fontSize: 14, fontWeight: 600 }}>
                    Bật camera để thử áo trực tiếp hoặc tải ảnh từ thiết bị
                  </p>
                </div>
              ) : null}
            </div>

            {/* Trên Mobile/Tablet: đặt nhóm nút Camera gọn ngay dưới khung hình */}
            {!isDesktop ? cameraButtons : null}
          </div>

          {/* CỘT PHẢI — PANEL ĐIỀU KHIỂN */}
          <aside
            aria-label="Bảng điều khiển thử đồ"
            style={
              isDesktop
                ? {
                    ...controlPanelCard,
                    width: 320,
                    maxHeight: cameraHeight,
                    overflowY: 'auto',
                  }
                : controlPanelCard
            }
          >
            {/* 1. TRẠNG THÁI */}
            <div>
              <p style={sectionHeading}>1. Trạng thái</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 600,
                    backgroundColor: cameraReady ? '#E6F5EC' : '#EEF3F0',
                    color: cameraReady ? '#0E8A44' : '#64706A',
                  }}
                >
                  <Feather name={cameraReady ? 'video' : 'video-off'} size={12} />
                  <span>{cameraReady ? 'Camera Ready' : 'Camera Off'}</span>
                </span>

                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 600,
                    backgroundColor: aiReady ? '#E6F5EC' : '#FEF4DC',
                    color: aiReady ? '#0E8A44' : '#B4690E',
                  }}
                >
                  <Feather name="cpu" size={12} />
                  <span>{aiReady ? 'AI Worker Ready' : 'Offline'}</span>
                </span>
              </div>
            </div>

            {/* 2. CAMERA (Desktop hiển thị trong panel phải) */}
            {isDesktop ? (
              <>
                <div style={dividerStyle} />
                <div>
                  <p style={sectionHeading}>2. Camera</p>
                  {cameraButtons}
                </div>
              </>
            ) : null}

            {/* 3. THỬ ĐỒ AI */}
            <div style={dividerStyle} />
            <div>
              <p style={sectionHeading}>{isDesktop ? '3. Thử đồ AI' : '2. Thử đồ AI'}</p>
              <TryOnAiSection state={capture} signedIn={!!user} />
            </div>

            {/* 4. TÙY CHỈNH NÂNG CAO (Accordion thu gọn mặc định) */}
            <div style={dividerStyle} />
            <details>
              <summary
                style={{
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#1E242B',
                  textTransform: 'uppercase',
                  letterSpacing: 0.4,
                  listStylePosition: 'inside',
                }}
              >
                {isDesktop ? '4. Tùy chỉnh nâng cao' : '3. Tùy chỉnh nâng cao'}
              </summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
                <div
                  role="group"
                  aria-label="Tùy chỉnh hiển thị camera"
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}
                >
                  <button
                    type="button"
                    style={skeleton ? btnActiveChip : btnChip}
                    aria-pressed={skeleton}
                    onClick={() => setSkeleton(!skeleton)}
                  >
                    {skeleton ? 'Ẩn khung xương' : 'Hiện khung xương'}
                  </button>
                  <button
                    type="button"
                    style={garment ? btnActiveChip : btnChip}
                    aria-pressed={garment}
                    onClick={() => setGarment(!garment)}
                  >
                    {garment ? 'Ẩn áo AR' : 'Hiện áo AR'}
                  </button>
                  <button
                    type="button"
                    style={mirror ? btnActiveChip : btnChip}
                    aria-pressed={mirror}
                    onClick={() => setMirror(!mirror)}
                  >
                    {mirror ? 'Tắt lật gương' : 'Bật lật gương'}
                  </button>
                  <button
                    type="button"
                    style={showMetrics ? btnActiveChip : btnChip}
                    aria-expanded={showMetrics}
                    onClick={() => setShowMetrics(!showMetrics)}
                  >
                    {showMetrics ? 'Ẩn số đo' : 'Hiện số đo'}
                  </button>
                </div>

                <div
                  role="group"
                  aria-label="So sánh renderer"
                  style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}
                >
                  <button
                    type="button"
                    style={renderer === 'C1' ? btnActiveChip : btnChip}
                    aria-pressed={renderer === 'C1'}
                    onClick={() => setRenderer('C1')}
                  >
                    C1
                  </button>
                  <button
                    type="button"
                    style={renderer === 'C2' ? btnActiveChip : btnChip}
                    aria-pressed={renderer === 'C2'}
                    onClick={() => setRenderer('C2')}
                  >
                    C2
                  </button>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#1E242B' }}>
                    <input
                      type="checkbox"
                      checked={renderer === 'C2' && forearmOcclusion}
                      disabled={renderer === 'C1'}
                      onChange={(event) => setForearmOcclusion(event.currentTarget.checked)}
                    />
                    <span>Che cẳng tay</span>
                  </label>
                </div>

                <div style={{ display: 'grid', gap: 8, gridTemplateColumns: '1fr' }}>
                  {rows.map(({ key, label, min, max, step }) => (
                    <label key={key} style={{ fontSize: 12, color: '#1E242B' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{label}</span>
                        <output style={{ fontWeight: 600 }}>{calibration[key]}</output>
                      </div>
                      <input
                        style={{ display: 'block', width: '100%', accentColor: '#0E8A44' }}
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={calibration[key]}
                        onChange={(event) => {
                          const value = event.currentTarget.valueAsNumber;
                          setCalibration((previous) => ({ ...previous, [key]: value }));
                        }}
                      />
                    </label>
                  ))}
                </div>

                <button
                  type="button"
                  style={btnChip}
                  onClick={() => setCalibration(defaultCalibration)}
                >
                  Đặt lại hiệu chỉnh
                </button>
              </div>
            </details>

            {/* 5. HƯỚNG DẪN NGẮN */}
            <div style={dividerStyle} />
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                backgroundColor: '#F6F8F7',
                borderRadius: 10,
                padding: '8px 10px',
                fontSize: 12,
                color: '#64706A',
                lineHeight: 1.4,
              }}
            >
              <Feather name="info" size={14} color="#0E8A44" style={{ marginTop: 1, flexShrink: 0 }} />
              <span>Đứng đủ xa để thấy rõ vai, hai tay và thân người.</span>
            </div>
          </aside>
        </div>

        {/* Review & Kết quả FASHN */}
                  <TryOnReviewSection state={capture} compact={!isDesktop} />

        {/* Số đo hiệu năng tracking */}
        {showMetrics ? <MetricsPanel metrics={metrics} /> : null}
      </div>
    </section>
  );
}
