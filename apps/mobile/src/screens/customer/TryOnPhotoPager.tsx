import React, { useMemo } from 'react';
import { Image, PanResponder, StyleSheet, Text, View } from 'react-native';
import { EditorialButton } from '../../components/UiPrimitives';
import { colors } from '../../theme/tokens';

/** Hiển thị một ảnh đã tải và chuyển ảnh bằng nút hoặc vuốt ngang. */
export function TryOnPhotoPager({
  before,
  after,
  showOriginal,
  setShowOriginal,
  onResultLoad,
  onResultError,
  height,
}: {
  before: string;
  after: string;
  showOriginal: boolean;
  setShowOriginal: (value: boolean) => void;
  onResultLoad: () => void;
  onResultError: () => void;
  height: number;
}) {
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, { dx, dy }) =>
          Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.5,
        onPanResponderRelease: (_, { dx }) => {
          if (Math.abs(dx) >= 40) setShowOriginal(dx > 0);
        },
      }),
    [setShowOriginal],
  );

  return (
    <View style={styles.pager}>
      <View {...swipe.panHandlers} style={[styles.preview, { height }]}>
        <Image
          source={{ uri: showOriginal ? before : after }}
          resizeMode="contain"
          accessibilityLabel={showOriginal ? 'Ảnh gốc' : 'Ảnh thử đồ AI'}
          style={styles.image}
          onLoad={showOriginal ? undefined : onResultLoad}
          onError={showOriginal ? undefined : onResultError}
        />
      </View>
      <View style={styles.controls}>
        <Text accessibilityLiveRegion="polite" style={styles.indicator}>
          {showOriginal ? '1/2' : '2/2'}
        </Text>
        <EditorialButton
          label={showOriginal ? 'Xem ảnh AI' : 'Xem ảnh gốc'}
          variant="secondary"
          onPress={() => setShowOriginal(!showOriginal)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pager: { gap: 8 },
  preview: { width: '100%', overflow: 'hidden', borderRadius: 12, backgroundColor: colors.surfaceAlt },
  image: { width: '100%', height: '100%' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  indicator: { color: colors.muted, fontWeight: '600' },
});
