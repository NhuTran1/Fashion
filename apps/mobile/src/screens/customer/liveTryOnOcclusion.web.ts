import type { GarmentMesh } from './liveTryOnMesh.web';
import type { Landmark, Point } from './liveTryOnOverlay.web';

const sampleColumns = 14;
const sampleRows = 3;
const jointIndices = [[11, 13, 15], [12, 14, 16]];
type DepthLandmark = Landmark & { z: number };
type Forearm = { elbow: Point; dx: number; dy: number; length: number; radius: number };

/** Giữ lại các điểm đủ rõ, có cả tọa độ hình ảnh và độ sâu tương đối. */
function reliable(landmark: Landmark | undefined, confidence: number): landmark is DepthLandmark {
  return Boolean(landmark && landmark.visibility >= confidence && Number.isFinite(landmark.x) &&
    Number.isFinite(landmark.y) && Number.isFinite(landmark.z));
}

/** Kiểm tra một điểm thuộc đa giác torso hoặc viền ngoài áo. */
function contains(polygon: Point[], { x, y }: Point) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Lấy tọa độ dọc và ngang dải cẳng tay theo pixel camera. */
function samplePoint(arm: Forearm, column: number, transverse = 0): Point {
  const t = (column + 0.5) / sampleColumns;
  return {
    x: arm.elbow.x + t * arm.dx - transverse * arm.dy / arm.length,
    y: arm.elbow.y + t * arm.dy + transverse * arm.dx / arm.length,
  };
}

/** Loại các dự đoán yếu, cẳng tay quá ngắn và khớp có độ sâu gần mặt thân. */
function forearm(
  landmarks: Landmark[], indices: number[], width: number, height: number, confidence: number,
): Forearm | undefined {
  const [shoulder, elbow, wrist, left, right, leftHip, rightHip] =
    [...indices, 11, 12, 23, 24].map((index) => landmarks[index]);
  if (!reliable(shoulder, confidence) || !reliable(elbow, confidence) || !reliable(wrist, confidence) ||
    !reliable(left, confidence) || !reliable(right, confidence) ||
    !reliable(leftHip, confidence) || !reliable(rightHip, confidence)) return;
  const span = Math.hypot((left.x - right.x) * width, (left.y - right.y) * height);
  const shoulderY = (left.y + right.y) / 2;
  const hipY = (leftHip.y + rightHip.y) / 2;
  if (span < width * 0.045 || hipY - shoulderY < 0.07) return;
  const nearShoulder = Math.min(left.z, right.z);
  const nearHip = Math.min(leftHip.z, rightHip.z);
  const margin = 0.12 * span / width;
  for (const joint of [elbow, wrist]) {
    const t = Math.max(0, Math.min(1, (joint.y - shoulderY) / (hipY - shoulderY)));
    if (joint.z > nearShoulder + (nearHip - nearShoulder) * t - margin) return;
  }
  const dx = (wrist.x - elbow.x) * width;
  const dy = (wrist.y - elbow.y) * height;
  const length = Math.hypot(dx, dy);
  if (length < span * 0.18 || length > span * 1.45) return;
  const radius = Math.max(1.5, Math.min(span * 0.052, length * 0.16, 14));
  return { elbow: { x: elbow.x * width, y: elbow.y * height }, dx, dy, length, radius };
}

/** So sánh màu với vùng tham chiếu trên cùng cẳng tay, không dùng ngưỡng màu da. */
function matches(data: Uint8ClampedArray, index: number, reference: number) {
  const dr = data[index] - data[reference];
  const dg = data[index + 1] - data[reference + 1];
  const db = data[index + 2] - data[reference + 2];
  return data[index + 3] > 245 && data[reference + 3] > 245 && dr * dr + dg * dg + db * db <= 3 * 26 ** 2;
}

/** Trả về đoạn liên tục có ảnh và hình học cùng ủng hộ giả thuyết cẳng tay trước áo. */
export function findForearmStrip(mesh: GarmentMesh, arm: Forearm, data: Uint8ClampedArray): [number, number] | undefined {
  const rowStride = sampleColumns * 4;
  const reference = [2, 11].find((column) =>
    [-arm.radius, 0, arm.radius].every((offset) => !contains(mesh.outline, samplePoint(arm, column, offset))));
  if (reference === undefined) return;
  const ref = rowStride + reference * 4;
  if (!matches(data, ref - rowStride, ref) || !matches(data, ref + rowStride, ref)) return;
  let start = 0;
  let longest: [number, number] | undefined;
  for (let column = 3; column <= 10; column++) {
    const offset = column * 4;
    const inside = [-arm.radius, 0, arm.radius].every((side) => contains(mesh.torso, samplePoint(arm, column, side)));
    if (!inside || ![offset, offset + rowStride, offset + rowStride * 2].every((index) => matches(data, index, ref))) {
      start = 0;
      continue;
    }
    start ||= column;
    if (column > start && (!longest || column - start > longest[1] - longest[0])) longest = [start, column];
  }
  return longest;
}

/** Chỉ phục hồi pixel video trên dải cẳng tay đã kiểm tra và còn nằm trong alpha áo. */
function paintStrip(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, mesh: GarmentMesh, arm: Forearm, strip: [number, number]) {
  const radius = arm.radius * 0.72;
  const [start, end] = strip;
  const a = samplePoint(arm, start - 0.35, radius);
  const b = samplePoint(arm, end + 0.35, radius);
  const c = samplePoint(arm, end + 0.35, -radius);
  const d = samplePoint(arm, start - 0.35, -radius);
  ctx.save();
  try {
    ctx.beginPath();
    for (const { x, y } of mesh.torso) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.quadraticCurveTo((b.x + c.x) / 2 + arm.dx / sampleColumns, (b.y + c.y) / 2 + arm.dy / sampleColumns, c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.quadraticCurveTo((d.x + a.x) / 2 - arm.dx / sampleColumns, (d.y + a.y) / 2 - arm.dy / sampleColumns, a.x, a.y);
    ctx.closePath();
    ctx.clip();
    ctx.globalCompositeOperation = 'source-atop';
    ctx.drawImage(video, 0, 0, ctx.canvas.width, ctx.canvas.height);
  } finally {
    ctx.restore();
  }
}

/** Tái sử dụng một canvas 14 × 3 cho các mẫu pixel, chỉ khi bật thử nghiệm che tay. */
export class ForearmCompositor {
  private sampler?: CanvasRenderingContext2D;

  /** Phục hồi từng dải có đủ tín hiệu từ khớp, độ sâu tương đối và màu ảnh. */
  paint(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, mesh: GarmentMesh, landmarks: Landmark[], threshold: number) {
    const { width, height } = ctx.canvas;
    let painted = false;
    for (const indices of jointIndices) {
      const arm = forearm(landmarks, indices, width, height, Math.max(0.84, threshold));
      if (!arm || ![5, 7, 9].some((column) => contains(mesh.torso, samplePoint(arm, column)))) continue;
      try {
        const samples = this.sample(video, arm, width, height);
        const strip = samples && findForearmStrip(mesh, arm, samples);
        if (strip) {
          paintStrip(ctx, video, mesh, arm, strip);
          painted = true;
        }
      } catch {
        // Một lỗi đọc pixel chỉ bỏ qua lớp che tay ở frame hiện tại.
      }
    }
    return painted;
  }

  /** Lấy ba hàng mẫu ngang cẳng tay trong một lần đọc pixel. */
  private sample(video: HTMLVideoElement, arm: Forearm, width: number, height: number) {
    if (!this.sampler) {
      const canvas = document.createElement('canvas');
      canvas.width = sampleColumns;
      canvas.height = sampleRows;
      this.sampler = canvas.getContext('2d', { willReadFrequently: true }) ?? undefined;
    }
    const ctx = this.sampler;
    if (!ctx) return;
    ctx.resetTransform();
    ctx.clearRect(0, 0, sampleColumns, sampleRows);
    const along = sampleColumns / arm.length ** 2;
    const across = sampleRows / (2 * arm.radius * arm.length);
    const a = along * arm.dx;
    const b = -across * arm.dy;
    const c = along * arm.dy;
    const d = across * arm.dx;
    ctx.setTransform(a, b, c, d, -a * arm.elbow.x - c * arm.elbow.y, 1.5 - b * arm.elbow.x - d * arm.elbow.y);
    ctx.drawImage(video, 0, 0, width, height);
    return ctx.getImageData(0, 0, sampleColumns, sampleRows).data;
  }
}
