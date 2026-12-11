import type { ImageSourcePropType } from 'react-native';

/** Map bundled local studio product image tokens to static Metro assets. */
const PRODUCT_ASSET_MAP: Record<string, ImageSourcePropType> = {
  'asset://products/ao-dai-lua-ngoc.jpg': require('../../assets/products/ao-dai-lua-ngoc.jpg'),
  'asset://products/ao-dai-do-tet.jpg': require('../../assets/products/ao-dai-do-tet.jpg'),
  'asset://products/so-mi-linen.jpg': require('../../assets/products/so-mi-linen.jpg'),
  'asset://products/ao-thun-heavyweight.jpg': require('../../assets/products/ao-thun-heavyweight.jpg'),
  'asset://spin-demo/000.jpg': require('../../assets/spin-demo/000.jpg'),
  'asset://spin-demo/030.jpg': require('../../assets/spin-demo/030.jpg'),
  'asset://spin-demo/060.jpg': require('../../assets/spin-demo/060.jpg'),
  'asset://spin-demo/090.jpg': require('../../assets/spin-demo/090.jpg'),
  'asset://spin-demo/120.jpg': require('../../assets/spin-demo/120.jpg'),
  'asset://spin-demo/150.jpg': require('../../assets/spin-demo/150.jpg'),
  'asset://spin-demo/180.jpg': require('../../assets/spin-demo/180.jpg'),
  'asset://spin-demo/210.jpg': require('../../assets/spin-demo/210.jpg'),
  'asset://spin-demo/240.jpg': require('../../assets/spin-demo/240.jpg'),
  'asset://spin-demo/270.jpg': require('../../assets/spin-demo/270.jpg'),
  'asset://spin-demo/300.jpg': require('../../assets/spin-demo/300.jpg'),
  'asset://spin-demo/330.jpg': require('../../assets/spin-demo/330.jpg'),
};

/** Resolve an `asset://` URI to a bundled React Native image source. */
export function resolveLocalProductAsset(uri?: string): ImageSourcePropType | undefined {
  return uri ? PRODUCT_ASSET_MAP[uri] : undefined;
}
