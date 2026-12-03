import type { ImageSourcePropType } from 'react-native';

/** Map bundled local studio product image tokens to static Metro assets. */
const PRODUCT_ASSET_MAP: Record<string, ImageSourcePropType> = {
  'asset://products/ao-dai-lua-ngoc.jpg': require('../../assets/products/ao-dai-lua-ngoc.jpg'),
  'asset://products/ao-dai-do-tet.jpg': require('../../assets/products/ao-dai-do-tet.jpg'),
  'asset://products/so-mi-linen.jpg': require('../../assets/products/so-mi-linen.jpg'),
  'asset://products/ao-thun-heavyweight.jpg': require('../../assets/products/ao-thun-heavyweight.jpg'),
};

/** Resolve an `asset://products/...` URI to a bundled React Native image source. */
export function resolveLocalProductAsset(uri?: string): ImageSourcePropType | undefined {
  return uri ? PRODUCT_ASSET_MAP[uri] : undefined;
}
