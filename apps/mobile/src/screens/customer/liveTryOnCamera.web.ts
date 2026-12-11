import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import {
  type Calibration, drawShirt, drawSkeleton, TorsoTracker, torsoVisibility,
} from './liveTryOnOverlay.web';
import { buildGarmentMesh, paintGarmentMesh } from './liveTryOnMesh.web';
import { ForearmCompositor } from './liveTryOnOcclusion.web';

export type Facing = 'user' | 'environment';
type Delegate = 'GPU' | 'CPU';
export type Renderer = 'C1' | 'C2';
export type CameraSettings = Calibration & {
  garment: boolean;
  skeleton: boolean;
  renderer: Renderer;
  forearmOcclusion: boolean;
};
export type CameraStatus = 'loading' | 'searching' | 'tracked' | 'holding' | 'low' | 'missing';
type Percentiles = { p50: number; p95: number; samples: number };
export type CameraMetrics = {
  cameraFps: number | null;
  updateRate: number;
  overlayRate: number;
  skipped: number | null;
  visibility: number;
  inference: number;
  render: number;
  delegate: Delegate;
  renderer: Renderer;
  forearmOcclusion: boolean;
  seconds: number;
  benchmark?: {
    tracking: Percentiles;
    trackingToOverlay?: Percentiles;
    rendering: Percentiles;
    cameraFps: number | null;
    updateRate: number;
    overlayRate: number;
    skipped: number | null;
    meshFrames: number;
    fallbackFrames: number;
    forearmFrames: number;
  };
};

const wasm = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm';
const modelAssetPath = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const measurementMs = 60_000;

/** Tạo Pose Lite dùng cho video hoặc kiểm tra một ảnh đã chọn. */
export async function createTryOnPoseLandmarker(runningMode: 'IMAGE' | 'VIDEO', delegate: Delegate) {
  const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
  const files = await FilesetResolver.forVisionTasks(wasm);
  return PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath, delegate }, runningMode, numPoses: 1,
  });
}

/** Tính percentile nearest-rank từ các mẫu trong phiên đo. */
function percentiles(samples: number[]): Percentiles {
  const ordered = [...samples].sort((a, b) => a - b);
  return {
    p50: ordered[Math.ceil(ordered.length * 0.50) - 1],
    p95: ordered[Math.ceil(ordered.length * 0.95) - 1],
    samples: ordered.length,
  };
}

/** Giải thích lỗi camera theo trạng thái quyền và thiết bị. */
function cameraError(error: unknown) {
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Quyền camera bị từ chối. Hãy cấp quyền trong cài đặt trang rồi thử lại.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Không tìm thấy camera phù hợp. Hãy kiểm tra thiết bị hoặc thử camera trước.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Không thể mở camera. Hãy kiểm tra xem ứng dụng khác có đang dùng camera.';
    default:
      return 'Không thể phát video camera. Hãy thử mở lại.';
  }
}

type SessionOptions = {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  image: HTMLImageElement;
  facing: Facing;
  exactFacing: boolean;
  settings: () => CameraSettings;
  onCamera: (facing: Facing, settings: MediaTrackSettings) => void;
  onVideoSize: (width: number, height: number) => void;
  onSwitchAvailable: (available: boolean) => void;
  onStatus: (status: CameraStatus) => void;
  onMetrics: (metrics: CameraMetrics) => void;
  onError: (error: string) => void;
};

/** Mở một phiên camera và xử lý mỗi khung mới ngay khi trình duyệt cung cấp. */
export function openCamera(options: SessionOptions): () => void {
  const { video, canvas, image } = options;
  const ctx = canvas.getContext('2d');
  const trackingFrame = document.createElement('canvas');
  const trackingContext = trackingFrame.getContext('2d', { alpha: false });
  const forearms = new ForearmCompositor();
  let tracker = new TorsoTracker();
  const videoFrames = typeof video.requestVideoFrameCallback === 'function';
  const trackingSamples: number[] = [];
  const overlaySamples: number[] = [];
  const renderSamples: number[] = [];
  let benchmark: CameraMetrics['benchmark'];
  let benchmarkFrames = 0;
  let benchmarkDraws = 0;
  let benchmarkSkipped = 0;
  let meshFrames = 0;
  let fallbackFrames = 0;
  let forearmFrames = 0;
  let active = true;
  let stream: MediaStream | undefined;
  let model: PoseLandmarker | undefined;
  let delegate: Delegate = 'GPU';
  let ended: (() => void) | undefined;
  let callbackId: number | undefined;
  let watchdogId: number | undefined;
  let wasDrawn = false;
  let lastTimestamp = -Infinity;
  let lastVideoTime = -Infinity;
  let lastCount: number | undefined;
  let hasFrameCounter = false;
  let fallbackInterval = 1 / 30;
  let skipped = 0;
  let windowFrames = 0;
  let windowStart = 0;
  let windowUpdates = 0;
  let windowDraws = 0;
  let benchmarkStart = 0;
  let status: CameraStatus = 'loading';
  let renderer = options.settings().renderer;
  let forearmOcclusion = renderer === 'C2' && options.settings().forearmOcclusion;

  /** Bắt đầu cửa sổ đo mới khi đổi renderer hoặc delegate. */
  function resetBenchmark() {
    benchmark = undefined;
    trackingSamples.length = overlaySamples.length = renderSamples.length = 0;
    benchmarkStart = windowFrames = windowUpdates = windowDraws = skipped = 0;
    benchmarkFrames = benchmarkDraws = benchmarkSkipped = meshFrames = fallbackFrames = forearmFrames = 0;
  }

  /** Cập nhật thông báo pose khi trạng thái thay đổi. */
  function report(next: CameraStatus) {
    if (status === next) return;
    status = next;
    options.onStatus(next);
  }

  /** Giải phóng mọi tài nguyên thuộc phiên, kể cả khi kết thúc giữa lúc khởi tạo. */
  function stop() {
    if (!active) return;
    active = false;
    video.removeEventListener('resize', reportVideoSize);
    trackingFrame.width = trackingFrame.height = 0;
    if (callbackId !== undefined) {
      if (videoFrames) video.cancelVideoFrameCallback(callbackId);
      else cancelAnimationFrame(callbackId);
    }
    if (watchdogId !== undefined) clearInterval(watchdogId);
    image.onerror = null;
    const tracks = stream?.getTracks() ?? [];
    for (const track of tracks) {
      if (ended) track.removeEventListener('ended', ended);
      track.stop();
    }
    if (video.srcObject === stream) {
      video.pause();
      video.srcObject = null;
    }
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    model?.close();
  }

  /** Hiển thị lỗi và đóng camera để người dùng có thể thử lại. */
  function fail(message: string) {
    if (!active) return;
    stop();
    options.onError(message);
  }

  /** Lập lịch một callback, giữ độ sâu hàng đợi frame ở mức một. */
  function schedule() {
    if (!active) return;
    callbackId = videoFrames
      ? video.requestVideoFrameCallback((_, meta) => frame(meta.mediaTime, meta.presentedFrames))
      : requestAnimationFrame(() => {
          const quality = video.getVideoPlaybackQuality?.();
          const presented = quality && quality.totalVideoFrames - quality.droppedVideoFrames;
          frame(video.currentTime, presented && presented > 0 ? presented : undefined);
        });
  }

  /** Ghi tỷ lệ trình bày frame và số lần cập nhật độc lập trong cùng cửa sổ đo. */
  function publish(now: number, visibility: number, inference: number, render: number) {
    const elapsed = (now - windowStart) / 1000;
    if (elapsed < 1) return;
    options.onMetrics({
      cameraFps: hasFrameCounter ? windowFrames / elapsed : null,
      skipped: hasFrameCounter ? skipped : null,
      updateRate: windowUpdates / elapsed,
      overlayRate: windowDraws / elapsed,
      visibility,
      inference,
      render,
      delegate,
      renderer,
      forearmOcclusion,
      seconds: Math.min(60, (now - benchmarkStart) / 1000),
      benchmark,
    });
    windowStart = now;
    windowFrames = windowUpdates = windowDraws = 0;
  }

  /** Ghi nhận kích thước frame thật, kể cả khi camera đổi hướng hoặc kích thước. */
  function reportVideoSize() {
    if (active && video.videoWidth && video.videoHeight) options.onVideoSize(video.videoWidth, video.videoHeight);
  }

  /** Thu nhỏ nguyên frame cho tracking; landmarks chuẩn hóa vẫn dùng được trên video và overlay. */
  function trackingInput() {
    const { videoWidth, videoHeight } = video;
    const scale = Math.min(1, 640 / Math.max(videoWidth, videoHeight), 480 / Math.min(videoWidth, videoHeight));
    if (scale === 1 || !trackingContext) return video;
    const width = Math.max(1, Math.round(videoWidth * scale));
    const height = Math.max(1, Math.round(videoHeight * scale));
    if (trackingFrame.width !== width || trackingFrame.height !== height) {
      trackingFrame.width = width;
      trackingFrame.height = height;
    }
    trackingContext.drawImage(video, 0, 0, width, height);
    return trackingFrame;
  }

  /** Chạy inference, vẽ trong hệ tọa độ video và đo lệnh Canvas bằng đồng hồ JS. */
  function frame(mediaTime: number, count?: number) {
    callbackId = undefined;
    if (!active || !model || !ctx) return;
    const sameFrame = count === undefined
      ? mediaTime - lastVideoTime < fallbackInterval * 0.9
      : count === lastCount;
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || sameFrame) {
      schedule();
      return;
    }
    lastVideoTime = mediaTime;
    const settings = options.settings();
    const occlusionEnabled = settings.renderer === 'C2' && settings.forearmOcclusion;
    const changedRenderer = settings.renderer !== renderer || occlusionEnabled !== forearmOcclusion;
    const delta = count === undefined ? 0 : lastCount === undefined || changedRenderer ? 1 : Math.max(1, count - lastCount);
    if (changedRenderer) {
      renderer = settings.renderer;
      forearmOcclusion = occlusionEnabled;
      resetBenchmark();
    }
    if (count !== undefined) {
      hasFrameCounter = true;
      windowFrames += delta;
      skipped += delta - 1;
    }
    lastCount = count;

    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    const started = performance.now();
    lastTimestamp = Math.max(started, lastTimestamp + 0.01);
    if (!benchmarkStart) benchmarkStart = windowStart = started;
    let landmarks;
    try {
      landmarks = model.detectForVideo(trackingInput(), lastTimestamp).landmarks[0] ?? [];
    } catch {
      if (delegate === 'GPU') {
        model.close();
        model = undefined;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        tracker = new TorsoTracker();
        resetBenchmark();
        lastCount = undefined;
        report('loading');
        void initModel('CPU');
      } else {
        fail('MediaPipe không thể xử lý video. Hãy mở lại camera để thử lại.');
      }
      return;
    }
    const inferred = performance.now();
    const visibility = torsoVisibility(landmarks);
    const tracked = tracker.update(landmarks, visibility, inferred, settings, renderer === 'C2');
    const torso = tracker.current(inferred, settings.holdMs);
    const paintStart = performance.now();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let drewMesh = false;
    let drewShirt = false;
    let drewForearm = false;
    if (settings.garment && torso && image.naturalWidth) {
      if (renderer === 'C2') {
        try {
          const mesh = buildGarmentMesh(torso, [tracker.sleeve(0, inferred), tracker.sleeve(1, inferred)],
            { x: canvas.width, y: canvas.height }, settings);
          if (mesh) {
            paintGarmentMesh(ctx, image, mesh);
            if (tracked && forearmOcclusion) {
              drewForearm = forearms.paint(ctx, video, mesh, landmarks, settings.confidence);
            }
            drewMesh = true;
          }
        } catch {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
      }
      drewShirt = drewMesh || drawShirt(ctx, image, torso, settings);
    }
    if (settings.skeleton) drawSkeleton(ctx, landmarks, settings.confidence);
    const painted = performance.now();
    wasDrawn = drewShirt || settings.skeleton;
    report(tracked ? 'tracked' : torso ? 'holding' : landmarks.length ? 'low' : 'missing');
    windowUpdates += 1;
    windowDraws += Number(drewShirt);
    if (!benchmark) {
      if (started - benchmarkStart < measurementMs) {
        benchmarkFrames += delta;
        benchmarkSkipped += Math.max(0, delta - 1);
        benchmarkDraws += Number(drewShirt);
        meshFrames += Number(drewMesh);
        fallbackFrames += Number(renderer === 'C2' && drewShirt && !drewMesh);
        forearmFrames += Number(drewForearm);
        trackingSamples.push(inferred - started);
        renderSamples.push(painted - paintStart);
        if (tracked && drewShirt) overlaySamples.push(painted - started);
      } else {
        benchmark = {
          tracking: percentiles(trackingSamples),
          trackingToOverlay: overlaySamples.length ? percentiles(overlaySamples) : undefined,
          rendering: percentiles(renderSamples),
          cameraFps: hasFrameCounter ? benchmarkFrames / 60 : null,
          updateRate: trackingSamples.length / 60,
          overlayRate: benchmarkDraws / 60,
          skipped: hasFrameCounter ? benchmarkSkipped : null,
          meshFrames,
          fallbackFrames,
          forearmFrames,
        };
        trackingSamples.length = overlaySamples.length = renderSamples.length = 0;
      }
    }
    publish(painted, visibility, inferred - started, painted - paintStart);
    schedule();
  }

  /** Tải model Lite một lần theo delegate, với CPU dự phòng. */
  async function initModel(requested: Delegate) {
    if (!ctx) return;
    try {
      const instance = await createTryOnPoseLandmarker('VIDEO', requested);
      if (!active) {
        instance.close();
        return;
      }
      model = instance;
      delegate = requested;
      report('searching');
      schedule();
    } catch {
      if (!active) return;
      if (requested === 'GPU') await initModel('CPU');
      else fail('Không tải được MediaPipe Pose Lite. Hãy kiểm tra kết nối mạng và thử lại.');
    }
  }

  /** Ưu tiên HD và thử lại ở 640×480 nếu trình duyệt từ chối bộ ràng buộc. */
  function requestStream(width: number, height: number) {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: options.exactFacing ? { exact: options.facing } : { ideal: options.facing },
        width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30, max: 30 },
      },
    });
  }

  /** Yêu cầu quyền camera ngay sau thao tác Start hoặc chuyển camera. */
  async function start() {
    if (!ctx) {
      fail('Trình duyệt không hỗ trợ Canvas 2D.');
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      fail('Camera cần HTTPS hoặc localhost và trình duyệt hỗ trợ quyền camera.');
      return;
    }
    try {
      const acquired = await requestStream(1280, 720).catch((error: unknown) => {
        if (!active || !(error instanceof Error) || error.name !== 'OverconstrainedError') throw error;
        return requestStream(640, 480);
      });
      if (!active) {
        acquired.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = acquired;
      const track = acquired.getVideoTracks()[0];
      ended = () => fail('Camera đã ngắt hoặc quyền truy cập đã bị thu hồi.');
      track.addEventListener('ended', ended);
      const settings = track.getSettings();
      const facing = settings.facingMode === 'environment' ? 'environment' :
        settings.facingMode === 'user' ? 'user' : options.facing;
      fallbackInterval = 1 / (settings.frameRate || 30);
      options.onCamera(facing, settings);
      video.addEventListener('resize', reportVideoSize);
      video.srcObject = acquired;
      await video.play();
      if (!active) return;
      reportVideoSize();
      void navigator.mediaDevices.enumerateDevices().then((devices) => {
        if (active) options.onSwitchAvailable(navigator.mediaDevices.getSupportedConstraints().facingMode === true &&
          devices.filter((device) => device.kind === 'videoinput').length > 1);
      }).catch(() => undefined);
      // Xóa overlay hết hạn kể cả khi camera tạm ngừng cung cấp frame.
      watchdogId = window.setInterval(() => {
        if (wasDrawn && performance.now() - lastTimestamp > options.settings().holdMs + 100) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          wasDrawn = false;
          report('searching');
        }
      }, 100);
      void initModel('GPU');
    } catch (error) {
      fail(cameraError(error));
    }
  }

  void start();
  return stop;
}
