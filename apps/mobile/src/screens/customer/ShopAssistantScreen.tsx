import React, { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { fashionApi } from '../../api/client';
import { EditorialButton, FieldInput, GarmentArtwork } from '../../components/UiPrimitives';
import { useApp } from '../../state/AppContext';
import { colors, radius, spacing } from '../../theme/tokens';
import type { Product, ShopAssistantReply } from '../../types/api';
import { formatVnd, getLowestActivePrice } from '../../utils/format';
import { productAngleImages } from '../../utils/product-images';
import { resolveChatItems, shopDestinations, shoppingIntent } from '../../utils/shopping-chat';
import type { ShopDestination } from '../../utils/shopping-chat';
import type { AppRoute } from '../../state/AppContext';

const SAMPLE_QUESTIONS = ['Gợi ý đồ đi chơi cho nam', 'Gợi ý đồ công sở cho nữ', 'Áo sơ mi trắng dưới 450 nghìn'];

type ThreadReply = Omit<ShopAssistantReply, 'source'> & {
  source?: ShopAssistantReply['source'];
  destination?: ShopDestination;
  adding?: boolean;
  shownOnCatalog?: boolean;
  login?: boolean;
};

export function ShopAssistantScreen({ onNavigate, onCatalogShown }: {
  onNavigate: () => void;
  onCatalogShown: (message: string) => void;
}) {
  const { user, navigate, handleApiError } = useApp();
  const [question, setQuestion] = useState('');
  const [conversations, setConversations] = useState<Array<{ id: number; question: string; answer: ThreadReply }>>([]);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const thread = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const nextId = useRef(0);
  const sending = useRef(false);
  const catalogContext = useRef<string | undefined>(undefined);
  const isCustomer = user?.role === 'CUSTOMER';

  const open = (route: AppRoute) => {
    onNavigate();
    navigate(route);
  };

  /** Xử lý yêu cầu mở trang và chọn món trong chat, còn tư vấn dựa trên catalog từ API. */
  const ask = async (value: string) => {
    const text = value.trim();
    if (text.length < 2 || sending.current) return;
    sending.current = true;
    setWaiting(true);
    setError('');
    try {
      const intent = shoppingIntent(text);
      let answer: ThreadReply;
      let resultsRoute: AppRoute | undefined;
      if (intent.type === 'collection') {
        const seasonLabel = intent.season === 'winter' ? 'mùa đông' : 'mùa hè';
        const audienceLabel = intent.audience === 'MEN' ? ' cho nam'
          : intent.audience === 'WOMEN' ? ' cho nữ' : intent.audience ? ' cho cả nam và nữ' : '';
        answer = { reply: `Mình đã hiển thị sản phẩm ${seasonLabel}${audienceLabel} nha.`, products: [] };
        catalogContext.current = seasonLabel + audienceLabel;
        resultsRoute = { name: 'catalog', view: 'products', season: intent.season, audience: intent.audience };
      } else if (!isCustomer && (intent.type === 'add' || (intent.type === 'address' && intent.scope === 'saved'))) {
        answer = { reply: 'Đăng nhập để dùng giỏ hàng và xem địa chỉ đã lưu.', products: [], login: true };
      } else if (intent.type === 'address') {
        if (intent.scope === 'location') {
          answer = {
            reply: 'Để xem vị trí hiện tại, mở Sổ địa chỉ, chọn bản đồ rồi bấm “Dùng vị trí của tôi”. Trình duyệt sẽ hỏi bạn trước khi lấy vị trí.',
            products: [], destination: 'addresses',
          };
        } else if (intent.scope === 'store') {
          const origin = await fashionApi.getStoreLocation();
          answer = {
            reply: origin.demo
              ? 'Cửa hàng demo đang dùng một điểm gửi hàng ở TP.HCM để ước tính khoảng cách.'
              : `Điểm gửi hàng của cửa hàng là ${origin.label}.`,
            products: [],
          };
        } else {
          const addresses = await fashionApi.listAddresses();
          const defaults = addresses.filter(({ isDefault }) => isDefault);
          const saved = addresses.length === 1 ? addresses[0] : defaults.length === 1 ? defaults[0] : undefined;
          answer = {
            reply: saved
              ? `Địa chỉ giao hàng ${saved.isDefault ? 'mặc định' : 'đã lưu'} của bạn là ${saved.addressText}. Mở sổ địa chỉ để kiểm tra hoặc chỉnh sửa.`
              : addresses.length
                ? `Bạn có ${addresses.length} địa chỉ đã lưu. Mở sổ địa chỉ để xem và chọn địa chỉ muốn dùng.`
                : 'Tài khoản của bạn chưa lưu địa chỉ giao hàng. Bạn có thể thêm địa chỉ trong sổ địa chỉ.',
            products: [], destination: 'addresses',
          };
        }
      } else if (intent.type === 'navigate') {
        answer = { reply: 'Bạn có thể mở trang ở đây.', products: [], destination: intent.destination };
      } else if (intent.type === 'add') {
        const recent = [...conversations].reverse().find(({ answer: turn }) =>
          turn.source && turn.products.length)?.answer.products ?? [];
        const selection = resolveChatItems(intent.reference, recent);
        if (selection.fromHistory) {
          answer = {
            reply: selection.products.length
              ? 'Chọn đúng cỡ và màu rồi xác nhận thêm món vào giỏ.'
              : 'Mình chưa xác định được món đó. Hãy hỏi tìm sản phẩm hoặc chọn số món trong kết quả gần nhất.',
            products: selection.products,
            adding: true,
          };
        } else {
          const match = await fashionApi.askShoppingAssistant(text, catalogContext.current);
          if (match.context) catalogContext.current = match.context;
          answer = match.products.length ? {
            ...match,
            reply: 'Mình tìm được các món dưới đây. Chọn đúng cỡ và màu rồi xác nhận thêm vào giỏ.',
            adding: true,
          } : match;
        }
      } else {
        answer = await fashionApi.askShoppingAssistant(text, catalogContext.current, !isCustomer);
        if (answer.context) catalogContext.current = answer.context;
        if (answer.products.length) {
          const assistantPicks = answer.products.map(({ id, variants }) => ({
            productId: id,
            variantIds: variants.map(({ id: variantId }) => variantId),
          }));
          answer = {
            ...answer,
            reply: 'Mình đã hiển thị các sản phẩm phù hợp trên trang nha.',
            shownOnCatalog: true,
          };
          resultsRoute = { name: 'catalog', view: 'products', assistantPicks };
        }
      }
      const id = nextId.current++;
      setConversations((current) => [...current.slice(-7), { id, question: text, answer }]);
      setQuestion('');
      if (resultsRoute) {
        navigate(resultsRoute);
        onCatalogShown(answer.reply);
      }
    } catch (err) {
      setError(handleApiError(err, 'Không gửi được câu hỏi. Thử lại sau.'));
    } finally {
      sending.current = false;
      setWaiting(false);
    }
  };

  return <View style={styles.body}>
    <ScrollView ref={thread} style={styles.thread} contentContainerStyle={styles.threadContent}
      onContentSizeChange={() => thread.current?.scrollToEnd({ animated: true })}>
      {!conversations.length ? <>
        <Text style={styles.hint}>Bạn đang tìm món gì? Chọn một câu hỏi hoặc nhập loại đồ, màu và khoảng giá.</Text>
        {SAMPLE_QUESTIONS.map((sample) => (
          <EditorialButton key={sample} label={sample} compact variant="secondary" disabled={waiting}
            onPress={() => void ask(sample)} />
        ))}
      </> : null}
      {conversations.map(({ id, question: prompt, answer }) => {
        const destination = answer.destination ? shopDestinations[answer.destination] : undefined;
        return (
          <View key={id} style={{ gap: spacing.sm }}>
            <View style={styles.outgoing}><Text style={styles.question}>{prompt}</Text></View>
            <View style={styles.incoming}>
              <Text accessibilityLiveRegion="polite">{answer.reply}</Text>

              {answer.login ? <EditorialButton label="Đăng nhập" compact onPress={() => open({ name: 'auth', mode: 'login' })} /> : null}
              {destination ? (
                <EditorialButton label={destination.label} compact variant="secondary" onPress={() => open(destination.route)} />
              ) : null}
              {!answer.shownOnCatalog && answer.products.map((product, index) => (
                <ChatProductCard key={product.id} product={product} position={index + 1}
                  startExpanded={Boolean(answer.adding)} open={open} isCustomer={isCustomer} />
              ))}
            </View>
          </View>
        );
      })}
      {waiting ? <Text style={styles.hint} accessibilityLiveRegion="polite">Đang tìm sản phẩm…</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
    </ScrollView>
    <View style={styles.composer}>
      <FieldInput label="Câu hỏi của bạn" value={question} onChangeText={setQuestion} maxLength={400}
        onSubmitEditing={() => void ask(question)} placeholder="Nhập câu hỏi" />
      <EditorialButton label="Gửi câu hỏi" disabled={question.trim().length < 2}
        loading={waiting} compact onPress={() => void ask(question)} />
    </View>
  </View>;
}
/** Dùng API giỏ hiện có sau khi khách xác nhận một biến thể được đề xuất. */
function ChatProductCard({ product, position, startExpanded, open, isCustomer }: {
  product: Product;
  position: number;
  startExpanded: boolean;
  isCustomer: boolean;
  open: (route: AppRoute) => void;
}) {
  const { refreshCart, handleApiError } = useApp();
  const variants = product.variants.filter((variant) => variant.status === 'ACTIVE' && variant.stockQuantity > 0);
  const [expanded, setExpanded] = useState(startExpanded);
  const [selectedId, setSelectedId] = useState(variants.length === 1 ? variants[0].id : undefined);
  const [addedId, setAddedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const selected = variants.find((variant) => variant.id === selectedId);
  const primary = selected ?? variants[0];
  const added = Boolean(selected && selected.id === addedId);

  const add = async () => {
    if (!selected || added || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await fashionApi.addCartItem({ variantId: selected.id, quantity: 1 });
      setAddedId(selected.id);
      await refreshCart();
    } catch (err) {
      setError(handleApiError(err, 'Không thêm được vào giỏ. Hãy kiểm tra lại màu, size và tồn kho.'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={styles.productCard}>
      <View style={styles.product}>
        <View style={{ width: 54 }}>
          <GarmentArtwork uri={productAngleImages(product.images, primary?.color ?? '')[0]?.url}
            altText={product.name} height={66} hideCaption />
        </View>
        <View style={{ flex: 1, gap: spacing.xs }}>
          <Text style={styles.question}>{position}. {product.name}</Text>
          <Text style={styles.hint}>Từ {formatVnd(getLowestActivePrice(product))}</Text>
        </View>
      </View>
      <View style={styles.actions}>
        <EditorialButton label="Xem sản phẩm" compact variant="ghost"
          onPress={() => open({ name: 'product', productId: product.id, initialVariantId: primary?.id })} />
        {variants.length > 0 && !expanded ? (
          <EditorialButton label="Chọn để thêm giỏ" compact variant="secondary" onPress={() => isCustomer ? setExpanded(true) : open({ name: 'auth', mode: 'login' })} />
        ) : null}
      </View>
      {expanded && variants.length ? (
        <View style={{ gap: spacing.xs }}>
          <Text style={styles.hint}>Chọn màu và cỡ</Text>
          <View style={styles.actions}>
            {variants.map((variant) => (
              <EditorialButton key={variant.id} label={`${variant.color} · Cỡ ${variant.size}`}
                disabled={busy} compact variant={variant.id === selectedId ? 'primary' : 'secondary'}
                onPress={() => { setSelectedId(variant.id); setError(''); }} />
            ))}
          </View>
          {selected ? <Text style={styles.hint}>{formatVnd(selected.price)} · 1 món</Text> : null}
          {added ? (
            <>
              <Text accessibilityLiveRegion="polite">Đã thêm 1 món {selected?.color}, cỡ {selected?.size} vào giỏ.</Text>
              <EditorialButton label="Mở giỏ hàng" compact variant="secondary" onPress={() => open({ name: 'cart' })} />
            </>
          ) : (
            <EditorialButton label="Xác nhận thêm vào giỏ" compact disabled={!selected} loading={busy}
              onPress={() => void add()} />
          )}
          {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, minHeight: 0 },
  login: { padding: spacing.md },
  thread: { flex: 1 },
  threadContent: { gap: spacing.sm, padding: spacing.sm },
  hint: { color: colors.muted, fontSize: 12 },
  outgoing: { alignSelf: 'flex-end', maxWidth: '90%', padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.accentSoft },
  incoming: { padding: spacing.sm, gap: spacing.sm, backgroundColor: colors.canvas, borderRadius: radius.md },
  composer: { borderTopWidth: 1, borderColor: colors.border, padding: spacing.sm, gap: spacing.xs },
  question: { fontWeight: '700', color: colors.ink },
  productCard: { backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.sm, gap: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  product: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
});
