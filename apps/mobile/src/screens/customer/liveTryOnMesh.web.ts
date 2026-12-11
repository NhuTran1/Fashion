import type { Calibration, Point, Torso, TorsoTracker } from './liveTryOnOverlay.web';

type Side = 0 | 1;
type Sleeve = ReturnType<TorsoTracker['sleeve']>;
type Triangle = readonly [number, number, number];
type FitAxes = { across: Point; down: Point; width: number; length: number };

// Điểm neo trên PNG 1254 × 1254: x, y theo mép alpha > 128 hoặc đường may,
// rồi đến phần đệm x, y riêng cho clip. Đệm giữ lại các đường cong ngoài lưới.
const sourceAnchors = {
  leftShoulder: [327, 221, -22, -14],
  leftCollar: [509, 136, 0, -16],
  collarCenter: [627, 155, 0, -19],
  rightCollar: [745, 136, 0, -16],
  rightShoulder: [927, 224, 22, -17],
  rightArmpit: [927, 623, 0, 0],
  rightHem: [937, 1102, 15, 18],
  leftHem: [317, 1104, -15, 16],
  leftArmpit: [327, 623, 0, 0],
  chestCenter: [627, 600, 0, 0],
  leftSleeveOuter: [85, 551, -15, 1],
  leftSleeveInner: [288, 691, 0, 14],
  rightSleeveOuter: [1168, 551, 16, 1],
  rightSleeveInner: [966, 690, 0, 15],
};
const anchor = {
  leftShoulder: 0, rightShoulder: 4, rightArmpit: 5, leftArmpit: 8,
  leftSleeveOuter: 10, leftSleeveInner: 11, rightSleeveOuter: 12, rightSleeveInner: 13,
};
const sourcePoints = Object.values(sourceAnchors);
const source = sourcePoints.map(([x, y, padX, padY]) => ({ x: (x + padX) / 1254, y: (y + padY) / 1254 }));
const outlines = {
  garment: [0, 1, 2, 3, 4, 12, 13, 5, 6, 7, 8, 11, 10],
  torso: [0, 4, 5, 6, 7, 8],
};
const countTorsoTriangles = 9;
const minAreaRatio = 0.18;
const maxTorsoAreaRatio = 4.5;
const maxSleeveAreaRatio = 9;
const indices: Triangle[] = [
  [0, 1, 9], [1, 2, 9], [2, 3, 9], [3, 4, 9], [4, 5, 9],
  [5, 6, 9], [6, 7, 9], [7, 8, 9], [8, 0, 9],
  // Đường chéo từ vai đến mép trong cửa tay tránh tam giác nách bị ép dẹt
  // khi MediaPipe trả về vai hẹp, trong khi vẫn dùng hai tam giác mỗi tay.
  [0, 8, 11], [0, 11, 10], [4, 13, 5], [4, 12, 13],
];

/** Tính gấp đôi diện tích có dấu để phát hiện tam giác lật hoặc bị ép dẹt. */
function area(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

const triangles = indices.map(([a, b, c]) => {
  const origin = source[a];
  const x = source[b].x - origin.x;
  const y = source[b].y - origin.y;
  const u = source[c].x - origin.x;
  const v = source[c].y - origin.y;
  const determinant = x * v - y * u;
  // Lấy vùng nguồn của từng tam giác kèm phần đệm cho bộ lọc ảnh và mép nối.
  const left = Math.max(0, Math.min(origin.x, source[b].x, source[c].x) - 0.025);
  const top = Math.max(0, Math.min(origin.y, source[b].y, source[c].y) - 0.025);
  const right = Math.min(1, Math.max(origin.x, source[b].x, source[c].x) + 0.025);
  const bottom = Math.min(1, Math.max(origin.y, source[b].y, source[c].y) + 0.025);
  return {
    a, b, c, origin, inverse: [v / determinant, -y / determinant, -u / determinant, x / determinant], determinant,
    crop: { x: left, y: top, width: right - left, height: bottom - top },
  };
});

/** Chặn hệ số biến dạng trong khoảng đã định. */
function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

/** Đổi vector ảnh chuẩn hóa sang đơn vị pixel camera. */
function pixels(point: Point, size: Point): Point {
  return { x: point.x * size.x, y: point.y * size.y };
}

/** Lấy trung điểm để canh các đường nối và cân hai nửa áo. */
function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Kiểm tra từng mảng mesh trước khi vẽ để tránh lật tam giác và kéo giãn quá mức. */
function triangleRatio(triangle: typeof triangles[number], points: Point[], scaleArea: number) {
  return area(points[triangle.a], points[triangle.b], points[triangle.c]) /
    (triangle.determinant * scaleArea);
}

/** Quy đổi đệm clip theo tỷ lệ áo, giữ riêng vị trí mép nhìn thấy. */
function paddedPoint(point: Point, index: number, axes: FitAxes, rotation = 0): Point {
  const [, , padX, padY] = sourcePoints[index];
  const px = padX * axes.width / 600;
  const py = padY * axes.length / 880;
  const x = axes.across.x * px + axes.down.x * py;
  const y = axes.across.y * px + axes.down.y * py;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { x: point.x + x * cos - y * sin, y: point.y + x * sin + y * cos };
}

/** Tính độ dài cạnh để chặn kéo giãn ngay cả khi diện tích tam giác còn hợp lệ. */
function edgeLength(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Dựng cửa tay ngắn theo vai–khuỷu, giữ chung hai neo vai/nách với thân áo. */
function fitSleeve(
  points: Point[], visible: Point[], side: Side, joint: Point, sleeve: Sleeve, size: Point, axes: FitAxes, scaleArea: number,
) {
  const sign = side === 0 ? -1 : 1;
  const shoulder = visible[side === 0 ? anchor.leftShoulder : anchor.rightShoulder];
  const armpit = visible[side === 0 ? anchor.leftArmpit : anchor.rightArmpit];
  const outer = side === 0 ? anchor.leftSleeveOuter : anchor.rightSleeveOuter;
  const inner = side === 0 ? anchor.leftSleeveInner : anchor.rightSleeveInner;
  const root = { x: shoulder.x + (armpit.x - shoulder.x) * 0.22, y: shoulder.y + (armpit.y - shoulder.y) * 0.22 };
  const restAngle = 0.86;
  const shortLength = Math.min(axes.width * 0.30, axes.length * 0.36);
  const cuffHalf = Math.min(axes.width * 0.125, edgeLength(shoulder, armpit) * 0.47, shortLength * 0.57);

  // Cửa tay vuông góc với hướng cánh tay và chỉ đi đến một phần của bắp tay.
  const setCuff = (angle: number, length: number) => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const ax = axes.across.x * sign;
    const ay = axes.across.y * sign;
    const vx = ax * cos + axes.down.x * sin;
    const vy = ay * cos + axes.down.y * sin;
    const nx = ax * sin - axes.down.x * cos;
    const ny = ay * sin - axes.down.y * cos;
    const centerX = root.x + vx * length;
    const centerY = root.y + vy * length;
    visible[outer] = { x: centerX + nx * cuffHalf, y: centerY + ny * cuffHalf };
    visible[inner] = { x: centerX - nx * cuffHalf, y: centerY - ny * cuffHalf };
    points[outer] = paddedPoint(visible[outer], outer, axes, sign * (angle - restAngle));
    points[inner] = paddedPoint(visible[inner], inner, axes, sign * (angle - restAngle));
  };

  setCuff(restAngle, shortLength);
  if (!sleeve) return;
  const elbow = pixels(sleeve.point, size);
  const dx = elbow.x - joint.x;
  const dy = elbow.y - joint.y;
  const armLength = Math.hypot(dx, dy);
  if (armLength < axes.width * 0.16) return;
  const across = sign * (dx * axes.across.x + dy * axes.across.y);
  const down = dx * axes.down.x + dy * axes.down.y;
  const targetAngle = clamp(Math.atan2(down, Math.max(across, 0.01)), -0.55, 1.37);
  const targetLength = Math.min(shortLength, Math.max(shortLength * 0.76, armLength * 0.53));
  const start = countTorsoTriangles + side * 2;
  const first = triangles[start];
  const last = triangles[start + 1];
  const reference = [first, last].map(({ a, b, c }) => ({
    area: area(points[a], points[b], points[c]),
    edges: [edgeLength(points[a], points[b]), edgeLength(points[b], points[c]), edgeLength(points[c], points[a])],
  }));

  // Tìm gần đúng biên biến dạng an toàn để góc tay không nhảy giữa các mức cố định.
  const attempt = (progress: number) => {
    setCuff(restAngle + (targetAngle - restAngle) * progress, shortLength + (targetLength - shortLength) * progress);
    return [first, last].every(({ a, b, c, determinant }, index) => {
      const actual = area(points[a], points[b], points[c]);
      const ratio = actual / reference[index].area;
      const normalized = actual / (determinant * scaleArea);
      return normalized >= minAreaRatio && normalized <= maxSleeveAreaRatio && ratio >= 0.29 && ratio <= 2.35 &&
        [edgeLength(points[a], points[b]), edgeLength(points[b], points[c]), edgeLength(points[c], points[a])]
          .every((edge, i) => edge / reference[index].edges[i] >= 0.48 && edge / reference[index].edges[i] <= 1.8);
    });
  };

  const directionWeight = clamp((armLength / axes.width - 0.16) / 0.12, 0, 1);
  const weight = clamp(sleeve.weight, 0, 1) * directionWeight;
  if (attempt(weight)) return;
  let low = 0;
  let high = weight;
  for (let i = 0; i < 6; i += 1) {
    const mid = (low + high) * 0.5;
    if (attempt(mid)) low = mid;
    else high = mid;
  }
  attempt(low);
}

/** Dựng lưới từ vai, hông và khuỷu trong hệ tọa độ pixel gốc của video. */
export function buildGarmentMesh(torso: Torso, sleeves: readonly [Sleeve, Sleeve], size: Point, fit: Calibration) {
  const [first, second] = torso.shoulders.map((point) => pixels(point, size));
  const reversed = first.x > second.x;
  const left = reversed ? second : first;
  const right = reversed ? first : second;
  const shoulders = midpoint(left, right);
  const [firstHip, secondHip] = torso.hips.map((point) => pixels(point, size));
  const hip = midpoint(firstHip, secondHip);
  const width = Math.hypot(right.x - left.x, right.y - left.y);
  if (width < size.x * 0.025) return undefined;
  const ux = (right.x - left.x) / width;
  const uy = (right.y - left.y) / width;
  const dx = hip.x - shoulders.x;
  const dy = hip.y - shoulders.y;
  const length = dy * ux - dx * uy;
  if (length < size.y * 0.025 || Math.abs(uy) > 0.75 || length < width * 0.35) return undefined;

  const hipDx = (secondHip.x - firstHip.x) * (reversed ? -1 : 1);
  const hipDy = (secondHip.y - firstHip.y) * (reversed ? -1 : 1);
  const hipSpan = hipDx * ux + hipDy * uy;
  if (hipSpan < width * 0.15) return undefined;
  const shoulderHalf = width * 0.5 * fit.width * fit.shoulderFit;
  const hemHalf = width * 0.5 * fit.width * clamp(hipSpan / width, 0.64, 1.22) * 1.08;
  const offsetX = ux * fit.offsetX * width - uy * fit.offsetY * length;
  const offsetY = uy * fit.offsetX * width + ux * fit.offsetY * length;
  const tx = dx * fit.length;
  const ty = dy * fit.length;
  const scaleArea = shoulderHalf * 2 * length * fit.length;
  const axes = { across: { x: ux, y: uy }, down: { x: -uy, y: ux }, width: shoulderHalf * 2, length: length * fit.length };

  // Cổ theo đường vai; gấu theo đường hông với góc tương đối được giới hạn.
  const hipAngle = clamp(Math.atan2(hipDy * ux - hipDx * uy, hipSpan), -0.23, 0.23);
  const hemX = ux * Math.cos(hipAngle) - uy * Math.sin(hipAngle);
  const hemY = uy * Math.cos(hipAngle) + ux * Math.sin(hipAngle);
  const position = (across: number, down: number, half = shoulderHalf, ax = ux, ay = uy): Point => ({
    x: shoulders.x + offsetX + across * ax * half + down * tx,
    y: shoulders.y + offsetY + across * ay * half + down * ty,
  });
  const collar = -0.085 + fit.collarOffset;
  const armpitHalf = shoulderHalf * 0.79 + hemHalf * 0.21;
  const visible = [
    position(-1, 0), position(-0.39, collar), position(0, collar + 0.037),
    position(0.39, collar), position(1, 0),
    position(1, 0.30, armpitHalf), position(1, 1, hemHalf, hemX, hemY), position(-1, 1, hemHalf, hemX, hemY),
    position(-1, 0.30, armpitHalf), position(0, 0.43),
  ];
  const points = visible.map((point, index) => paddedPoint(point, index, axes));
  fitSleeve(points, visible, 0, left, sleeves[reversed ? 1 : 0], size, axes, scaleArea);
  fitSleeve(points, visible, 1, right, sleeves[reversed ? 0 : 1], size, axes, scaleArea);
  if (!triangles.every((triangle, index) => {
    const ratio = triangleRatio(triangle, points, scaleArea);
    return ratio >= minAreaRatio && ratio <= (index < countTorsoTriangles ? maxTorsoAreaRatio : maxSleeveAreaRatio);
  })) return undefined;
  return { points, torso: outlines.torso.map((index) => visible[index]), outline: outlines.garment.map((index) => points[index]) };
}

export type GarmentMesh = NonNullable<ReturnType<typeof buildGarmentMesh>>;

/** Mở rộng clip dưới một pixel ở mép nối để Canvas không để lộ đường kháng răng cưa. */
function seamVertex(previous: Point, point: Point, next: Point, winding: number): Point {
  const ax = point.x - previous.x;
  const ay = point.y - previous.y;
  const bx = next.x - point.x;
  const by = next.y - point.y;
  const al = Math.hypot(ax, ay);
  const bl = Math.hypot(bx, by);
  const scale = 0.85 * winding / Math.max(0.35, 1 + (ax * bx + ay * by) / (al * bl));
  return { x: point.x + (ay / al + by / bl) * scale, y: point.y - (ax / al + bx / bl) * scale };
}

/** Vẽ từng tam giác affine từ cùng ảnh PNG và clip phần dư tại đường viền ngoài. */
export function paintGarmentMesh(ctx: CanvasRenderingContext2D, image: HTMLImageElement, mesh: GarmentMesh) {
  const { points } = mesh;
  ctx.save();
  try {
    ctx.beginPath();
    for (const { x, y } of mesh.outline) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.clip();
    const { naturalWidth, naturalHeight } = image;
    for (const { a, b, c, origin, inverse, determinant, crop } of triangles) {
      const p = points[a];
      const q = points[b];
      const r = points[c];
      const winding = Math.sign(determinant);
      const s = seamVertex(r, p, q, winding);
      const t = seamVertex(p, q, r, winding);
      const u = seamVertex(q, r, p, winding);
      const x = q.x - p.x;
      const y = r.x - p.x;
      const v = q.y - p.y;
      const w = r.y - p.y;
      const [ia, ib, ic, id] = inverse;
      const xx = x * ia + y * ib;
      const xy = x * ic + y * id;
      const yx = v * ia + w * ib;
      const yy = v * ic + w * id;
      ctx.save();
      try {
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
        ctx.lineTo(u.x, u.y);
        ctx.closePath();
        ctx.clip();
        ctx.transform(xx, yx, xy, yy, p.x - xx * origin.x - xy * origin.y, p.y - yx * origin.x - yy * origin.y);
        ctx.drawImage(image, crop.x * naturalWidth, crop.y * naturalHeight,
          crop.width * naturalWidth, crop.height * naturalHeight, crop.x, crop.y, crop.width, crop.height);
      } finally {
        ctx.restore();
      }
    }
  } finally {
    ctx.restore();
  }
}
