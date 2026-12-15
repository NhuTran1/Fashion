import type { ProductImage, Variant } from '../types/api';

/** Giữ đúng cặp size–màu nếu có, kể cả khi hết hàng; nếu thiếu cặp thì ưu tiên SKU còn hàng. */
export function resolveCatalogVariant(
  variants: readonly Variant[],
  key: 'size' | 'color',
  value: string,
  otherValue: string,
): Variant | undefined {
  const otherKey = key === 'size' ? 'color' : 'size';
  const candidates = variants.filter((variant) => variant.status === 'ACTIVE' && variant[key] === value);
  return candidates.find((variant) => variant[otherKey] === otherValue)
    ?? candidates.find((variant) => variant.stockQuantity > 0)
    ?? candidates[0];
}

/** Ưu tiên ảnh của màu đã chọn và hỗ trợ ảnh cũ chưa gắn màu. */
export function catalogImageIndex(images: readonly ProductImage[], color?: string): number {
  const normalize = (value: string) => value.trim().normalize('NFC').toLocaleLowerCase('vi');
  const matched = color ? images.findIndex((image) => {
    const parts = image.altText.split('|');
    return parts.length > 1 && normalize(parts[parts.length - 1]) === normalize(color);
  }) : -1;
  return Math.max(0, matched);
}
