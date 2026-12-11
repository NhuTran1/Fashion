export type Point = { x: number; y: number };
export type Landmark = Point & { visibility: number; z?: number };
export type Calibration = typeof defaultCalibration;
export type Torso = { shoulders: [Point, Point]; hips: [Point, Point] };
type TrackedElbow = { point: Landmark; seenAt: number };

export const defaultCalibration = {
  offsetX: 0,
  offsetY: -0.06,
  width: 1.12,
  length: 1.09,
  collarOffset: 0,
  shoulderFit: 1,
  confidence: 0.6,
  holdMs: 300,
};

const shirtAnchors = {
  leftShoulder: { x: 0.255, y: 0.183 },
  rightShoulder: { x: 0.745, y: 0.183 },
  leftTorso: { x: 0.254, y: 0.87 },
  rightTorso: { x: 0.746, y: 0.87 },
  collar: { x: 0.5, y: 0.189 },
  hem: { x: 0.5, y: 0.88 },
};
const torsoIndices = [11, 12, 23, 24];
const skeletonIndices = [11, 12, 13, 14, 23, 24];
const skeletonEdges = [[11, 12], [11, 13], [12, 14], [11, 23], [12, 24], [23, 24]];

/** Quy đổi điểm chuẩn hóa sang pixel của khung hình gốc. */
function toPixels(point: Point, width: number, height: number): Point {
  return { x: point.x * width, y: point.y * height };
}

/** Tính trung điểm của một cặp điểm neo. */
function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Lấy độ tin cậy thấp nhất trong hai vai và hai hông. */
export function torsoVisibility(landmarks: Landmark[]): number {
  return Math.min(...torsoIndices.map((index) => landmarks[index]?.visibility ?? 0));
}

/** Lọc EMA theo thời gian để phản ứng nhất quán ở các tốc độ tracking khác nhau. */
function smooth(previous: Point, current: Point, alpha: number): Point {
  return {
    x: previous.x + (current.x - previous.x) * alpha,
    y: previous.y + (current.y - previous.y) * alpha,
  };
}

/** Giữ pose hợp lệ trong thời gian ngắn và tái khởi tạo EMA khi phát hiện lại. */
export class TorsoTracker {
  private torso: Torso | undefined;
  private elbows: [TrackedElbow?, TrackedElbow?] = [];
  private lastSeen = -Infinity;
  private lost = true;

  /** Cập nhật bốn điểm neo khi đủ độ tin cậy. */
  update(landmarks: Landmark[], confidence: number, now: number, calibration: Calibration, trackSleeves = false): boolean {
    if (confidence < calibration.confidence || !torsoIndices.every((index) =>
      Number.isFinite(landmarks[index]?.x) && Number.isFinite(landmarks[index]?.y))) {
      this.lost = true;
      return false;
    }
    const torso = this.lost ? undefined : this.torso;
    const alpha = 1 - Math.exp(-(now - this.lastSeen) / 75);
    const [left, right, leftHip, rightHip] = torsoIndices.map((index) => landmarks[index]);
    this.torso = torso ? {
      shoulders: [smooth(torso.shoulders[0], left, alpha), smooth(torso.shoulders[1], right, alpha)],
      hips: [smooth(torso.hips[0], leftHip, alpha), smooth(torso.hips[1], rightHip, alpha)],
    } : { shoulders: [left, right], hips: [leftHip, rightHip] };
    if (this.lost || !trackSleeves) this.elbows = [];
    if (trackSleeves) {
      this.updateElbow(0, landmarks[13], now, calibration.confidence);
      this.updateElbow(1, landmarks[14], now, calibration.confidence);
    }
    this.lastSeen = now;
    this.lost = false;
    return true;
  }

  /** Trả về vị trí giữ gần nhất trong thời gian cấu hình. */
  current(now: number, holdMs: number): Torso | undefined {
    return now - this.lastSeen <= holdMs ? this.torso : undefined;
  }

  /** Giữ hướng tay áo khi khuỷu mất ngắn hạn rồi giảm dần về tư thế nghỉ. */
  sleeve(side: 0 | 1, now: number) {
    const elbow = this.elbows[side];
    if (!elbow || now - elbow.seenAt >= 180) return undefined;
    return { point: elbow.point, weight: Math.min(1, (180 - (now - elbow.seenAt)) / 120) };
  }

  /** Cập nhật khuỷu bằng cùng bộ lọc EMA của vai/hông. */
  private updateElbow(side: 0 | 1, landmark: Landmark | undefined, now: number, confidence: number) {
    if (!landmark || landmark.visibility < confidence ||
      !Number.isFinite(landmark.x) || !Number.isFinite(landmark.y)) return;
    const previous = this.elbows[side];
    const point = previous && now - previous.seenAt < 180
      ? { ...landmark, ...smooth(previous.point, landmark, 1 - Math.exp(-(now - previous.seenAt) / 75)) }
      : landmark;
    this.elbows[side] = { point, seenAt: now };
  }
}

/** Căn cổ và gấu áo theo vai và hông, dùng phép biến đổi affine 2D. */
export function drawShirt(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  torso: Torso,
  calibration: Calibration,
): boolean {
  const { width, height } = ctx.canvas;
  let [left, right] = torso.shoulders.map((point) => toPixels(point, width, height));
  if (left.x > right.x) [left, right] = [right, left];

  const shoulder = midpoint(left, right);
  const hip = toPixels(midpoint(...torso.hips), width, height);
  const dx = right.x - left.x;
  const dy = right.y - left.y;
  const shoulderWidth = Math.hypot(dx, dy);
  if (shoulderWidth < width * 0.025) return false;

  const ux = dx / shoulderWidth;
  const uy = dy / shoulderWidth;
  const torsoX = hip.x - shoulder.x;
  const torsoY = hip.y - shoulder.y;
  const torsoLength = torsoY * ux - torsoX * uy;
  if (torsoLength < height * 0.025) return false;

  const garmentWidth = (shirtAnchors.rightShoulder.x - shirtAnchors.leftShoulder.x) +
    shirtAnchors.rightTorso.x - shirtAnchors.leftTorso.x;
  const bodyWidth = shoulderWidth + Math.hypot(
    (torso.hips[0].x - torso.hips[1].x) * width,
    (torso.hips[0].y - torso.hips[1].y) * height,
  ) * 0.45;
  const scaleX = bodyWidth * calibration.width / garmentWidth;
  const scaleY = calibration.length / (shirtAnchors.hem.y - shirtAnchors.collar.y);
  const anchorX = shoulder.x + ux * calibration.offsetX * shoulderWidth -
    uy * calibration.offsetY * torsoLength;
  const anchorY = shoulder.y + uy * calibration.offsetX * shoulderWidth +
    ux * calibration.offsetY * torsoLength;
  const a = ux * scaleX;
  const b = uy * scaleX;
  const c = torsoX * scaleY;
  const d = torsoY * scaleY;

  ctx.save();
  ctx.transform(a, b, c, d,
    anchorX - a * shirtAnchors.collar.x - c * shirtAnchors.collar.y,
    anchorY - b * shirtAnchors.collar.x - d * shirtAnchors.collar.y,
  );
  ctx.drawImage(image, 0, 0, 1, 1);
  ctx.restore();
  return true;
}

/** Vẽ các điểm vai, khuỷu tay và hông đủ tin cậy cùng các đoạn nối. */
export function drawSkeleton(ctx: CanvasRenderingContext2D, landmarks: Landmark[], confidence: number) {
  const { width, height } = ctx.canvas;
  const points = new Map<number, Point>();
  for (const index of skeletonIndices) {
    const landmark = landmarks[index];
    if (landmark && landmark.visibility >= confidence &&
      Number.isFinite(landmark.x) && Number.isFinite(landmark.y)) {
      points.set(index, toPixels(landmark, width, height));
    }
  }

  ctx.strokeStyle = '#69f6ba';
  ctx.fillStyle = '#d8ff75';
  ctx.lineWidth = Math.max(2, width / 260);
  ctx.beginPath();
  for (const [from, to] of skeletonEdges) {
    const start = points.get(from);
    const end = points.get(to);
    if (!start || !end) continue;
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
  }
  ctx.stroke();
  for (const point of points.values()) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, ctx.lineWidth * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
