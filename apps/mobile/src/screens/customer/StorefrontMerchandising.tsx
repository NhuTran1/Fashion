import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EditorialButton, GarmentArtwork } from '../../components/UiPrimitives';
import { demoOfferPrice, type DemoOffer } from '../../mock/demoMerchandising';
import type { AppRoute } from '../../state/AppContext';
import { colors, radius, spacing } from '../../theme/tokens';
import type { Product, Variant } from '../../types/api';
import { formatVnd } from '../../utils/format';
import { findProductImageForColor } from '../../utils/product-images';

type OfferItem = { offer: DemoOffer; product: Product; variant: Variant };

/** Ghép mã mẫu với đúng SKU đang bán và còn hàng. */
export function matchDemoOffers(offers: DemoOffer[], products: Product[]): OfferItem[] {
  const available = new Map(products.flatMap((product) => product.variants
    .filter(({ status, stockQuantity }) => status === 'ACTIVE' && stockQuantity > 0)
    .map((variant) => [variant.sku, { product, variant }] as const)));
  return offers.flatMap((offer) => {
    const item = available.get(offer.sku);
    return item ? [{ offer, ...item }] : [];
  });
}

/** Trình bày ưu đãi demo và mở đúng màu, size đã được niêm yết trên thẻ. */
export function OfferGrid({ items, navigate, width }: {
  items: OfferItem[]; navigate: (route: AppRoute) => void; width: number;
}) {
  return <View style={styles.grid}>
    {items.map(({ offer, product, variant }) => (
      <Pressable key={offer.sku} accessibilityRole="button" accessibilityLabel={'Xem ưu đãi ' + product.name + ' size ' + variant.size}
        style={[styles.offerCard, { width: width >= 1180 ? '24%' : width >= 700 ? '32%' : '48%' }]}
        onPress={() => navigate({ name: 'product', productId: product.id, initialVariantId: variant.id, initialColor: variant.color })}>
        <View style={styles.photo}>
          <GarmentArtwork uri={(findProductImageForColor(product.images, variant.color) ?? product.images[0])?.url}
            altText={product.name} aspectRatio={1} hideCaption frameless />
          <Text style={styles.discount}>−{offer.percent}%</Text>
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.productName} numberOfLines={2}>{product.name}</Text>
          <Text style={styles.muted}>{variant.color} · Size {variant.size}</Text>
          <View style={styles.prices}>
            <Text style={styles.salePrice}>{formatVnd(demoOfferPrice(variant, offer))}</Text>
            <Text style={styles.originalPrice}>{formatVnd(variant.price)}</Text>
          </View>
          <Text style={styles.code}>{offer.code}</Text>
        </View>
      </Pressable>
    ))}
  </View>;
}

/** Footer dẫn đến các trang thực tế mà khách có thể dùng. */
export function StorefrontFooter({ navigate, onOpenChat }: { navigate: (route: AppRoute) => void; onOpenChat?: () => void }) {
  const groups: Array<{ label: string; links: Array<{ name: string; route: AppRoute }> }> = [
    { label: 'Mua sắm', links: [
      { name: 'Tất cả sản phẩm', route: { name: 'catalog', view: 'products' } },
      { name: 'Sản phẩm giảm giá', route: { name: 'catalog', view: 'offers' } },
    ] },
    { label: 'Hỗ trợ', links: [
      { name: 'Đơn hàng và đổi trả', route: { name: 'orders' } },
      { name: 'Phòng thử đồ AI', route: { name: 'tryon' } },
    ] },
  ];
  return <View style={styles.footer}>
    <View style={styles.footerGrid}>
      <View style={styles.brand}>
        <Text style={styles.footerBrand}>SỞI Fashion</Text>
        <Text style={styles.footerMuted}>Tìm đồ theo dịp, xem nhiều góc và chọn đúng size.</Text>
        {onOpenChat ? <EditorialButton label="Chat với cửa hàng" variant="secondary" compact onPress={onOpenChat} /> : null}
      </View>
      {groups.map(({ label, links }) => <View key={label} style={styles.footerCol}>
        <Text style={styles.footerHeading}>{label}</Text>
        {links.map(({ name, route }) => <Pressable key={name} accessibilityRole="link" onPress={() => navigate(route)}>
          <Text style={styles.footerLink}>{name}</Text>
        </Pressable>)}
      </View>)}
    </View>
    <Text style={styles.footerLegal}>SỞI Fashion · Cửa hàng trình diễn · Đặt hàng COD mô phỏng</Text>
  </View>;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: '1.25%', rowGap: spacing.md },
  offerCard: { backgroundColor: colors.surface, borderRadius: radius.md, borderColor: '#ead9c0', borderWidth: 1, overflow: 'hidden' },
  photo: { backgroundColor: '#f5efe8' },
  discount: { position: 'absolute', top: 10, left: 10, backgroundColor: '#843b2d', color: '#fff', fontSize: 13, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 5 },
  cardBody: { gap: 5, padding: spacing.sm },
  productName: { color: colors.ink, fontSize: 15, lineHeight: 19, fontWeight: '800' },
  muted: { fontSize: 12, color: colors.muted },
  prices: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  salePrice: { color: '#843b2d', fontSize: 15, fontWeight: '800' },
  originalPrice: { color: colors.muted, textDecorationLine: 'line-through', fontSize: 12 },
  code: { color: '#813c30', fontSize: 12, fontWeight: '700', alignSelf: 'flex-start', backgroundColor: '#fbede5', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 3 },
  footer: { borderRadius: radius.lg, backgroundColor: '#153a31', marginTop: spacing.lg, padding: spacing.xl, gap: spacing.xl },
  footerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xl },
  brand: { flexBasis: 240, flexGrow: 2, gap: spacing.sm },
  footerBrand: { color: '#ffffff', fontSize: 23, fontWeight: '800' },
  footerMuted: { color: '#d0e4db', lineHeight: 19 },
  footerCol: { flexBasis: 135, flexGrow: 1, gap: spacing.md },
  footerHeading: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  footerLink: { color: '#d0e4db', fontSize: 14, textDecorationLine: 'underline' },
  footerLegal: { color: '#d0e4db', borderTopColor: '#58776e', borderTopWidth: 1, paddingTop: spacing.md, fontSize: 12 },
});
