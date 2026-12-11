import type { ProductImage } from '../types/api';

const normalize = (value: string) => value.normalize('NFC').trim().toLocaleLowerCase('vi');

function taggedImages(images: ProductImage[], color: string) {
  return images.filter((image) => {
    const parts = image.altText.split('|');
    return parts.length > 1 && normalize(parts[parts.length - 1]) === normalize(color);
  });
}

/** Lấy các góc chụp cùng màu theo thứ tự ảnh trong catalog. */
export function productAngleImages(images: ProductImage[], color: string): ProductImage[] {
  const matching = taggedImages(images, color);
  if (matching.length) return matching;
  const untagged = images.filter((image) => !image.altText.includes('|'));
  return untagged.length ? untagged : images.slice(0, 1);
}

/** Chọn ảnh đầu tiên có nhãn khớp với màu biến thể. */
export function findProductImageForColor(images: ProductImage[], color: string): ProductImage | undefined {
  return taggedImages(images, color)[0];
}

/** Chọn các ảnh vòng xoay theo góc thực của đúng biến thể màu. */
export function productSpinFrames(
  images: ProductImage[],
  color: string,
  singleColor: boolean,
): Array<{ angle: number; image: ProductImage }> {
  const tagged = taggedImages(images, color);
  const candidates = tagged.length || !singleColor
    ? tagged
    : images.filter(({ altText }) => !altText.includes('|'));
  const angles = new Map<number, ProductImage>();
  for (const image of candidates) {
    const label = image.altText.split('|')[0].trim();
    const match = /^(?:góc\s+)?(\d{1,3})\s*°(?:\s|$)/iu.exec(label);
    if (!match) continue;
    const angle = Number(match[1]);
    if (angle < 360 && !angles.has(angle)) angles.set(angle, image);
  }
  const frames = [...angles].sort(([a], [b]) => a - b);
  if (!angles.has(0) || !angles.has(180) || frames.length < 8) return [];
  const coversFullTurn = frames.every(([angle], index) =>
    (index + 1 < frames.length ? frames[index + 1][0] : 360) - angle <= 60);
  return coversFullTurn ? frames.map(([angle, image]) => ({ angle, image })) : [];
}
