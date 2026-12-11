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
