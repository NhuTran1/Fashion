import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Modal, PanResponder, Platform, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { resolveApiMediaUrl } from '../api/client';
import { colors, radius, spacing } from '../theme/tokens';
import type { ProductImage } from '../types/api';
import { EditorialButton, GarmentArtwork } from './UiPrimitives';

type SpinFrame = { angle: number; image: Pick<ProductImage, 'url' | 'altText'> };
const sampleFrames: SpinFrame[] = Array.from({ length: 12 }, (_, index) => {
  const angle = index * 30;
  return {
    angle,
    image: {
      url: `asset://spin-demo/${String(angle).padStart(3, '0')}.jpg`,
      altText: `Áo khoác denim mẫu tại góc ${angle}°`,
    },
  };
});

/** Xoay ảnh theo màu đang chọn hoặc dùng áo mẫu khi sản phẩm chưa có đủ góc. */
export function ProductSpinViewer({ frames: productFrames, color, onClose }: {
  frames: SpinFrame[];
  color: string;
  onClose: () => void;
}) {
  const isSample = productFrames.length === 0;
  const frames = isSample ? sampleFrames : productFrames;
  const [index, setIndex] = useState(0);
  const lastStep = useRef(0);
  const warmed = useRef(new Set<string>());
  const { width, height } = useWindowDimensions();
  const pixelsPerFrame = Math.max(10, Math.min(width - 64, 480) / frames.length);
  const frame = frames[index];
  const count = frames.length;

  useEffect(() => {
    // Tải trước tối đa bốn khung liền kề theo mỗi chiều kể từ góc đang hiện.
    const offsets = [-4, -3, -2, -1, 1, 2, 3, 4];
    for (const offset of offsets) {
      const url = frames[(index + offset + count) % count].image.url;
      if (url.startsWith('garment://') || url.startsWith('asset://')) continue;
      const resolved = resolveApiMediaUrl(url);
      if (!resolved || warmed.current.has(resolved)) continue;
      warmed.current.add(resolved);
      void Image.prefetch(resolved).catch(() => warmed.current.delete(resolved));
    }
  }, [count, frames, index]);

  const drag = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) =>
      Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy),
    onPanResponderGrant: () => { lastStep.current = 0; },
    onPanResponderMove: (_, { dx }) => {
      const step = Math.trunc(-dx / pixelsPerFrame);
      const delta = step - lastStep.current;
      if (!delta) return;
      lastStep.current = step;
      setIndex((previous) => ((previous + delta) % count + count) % count);
    },
  }), [count, pixelsPerFrame]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.panel}>
          <View style={styles.toolbar}>
            <Text style={styles.heading}>{isSample ? 'Mẫu minh họa 360°' : 'Xem sản phẩm 360°'}</Text>
            <EditorialButton label="Đóng 360°" compact variant="ghost" onPress={onClose} />
          </View>
          {isSample ? (
            <Text style={styles.availability}>
              {color ? `Màu ${color} chưa có bộ ảnh 360°.` : 'Sản phẩm chưa có bộ ảnh 360°.'} Bạn đang xem áo khoác denim mẫu.
            </Text>
          ) : null}
          <View {...drag.panHandlers} accessibilityLabel="Kéo để xoay sản phẩm" style={dragStyle}>
            <View pointerEvents="none">
              <GarmentArtwork uri={frame.image.url} altText={frame.image.altText}
                height={Math.min(600, Math.max(150, height * 0.48))} fit="contain" hideCaption />
            </View>
          </View>
          <Text accessibilityLiveRegion="polite" style={styles.caption}>
            {frame.angle}° · Kéo ngang để xoay
          </Text>
          <View style={styles.toolbar}>
            <EditorialButton label="Xoay trái" compact variant="secondary"
              onPress={() => setIndex((previous) => (previous - 1 + count) % count)} />
            <EditorialButton label="Mặt trước" compact variant="ghost" onPress={() => setIndex(0)} />
            <EditorialButton label="Mặt sau" compact variant="ghost"
              onPress={() => setIndex(frames.findIndex(({ angle }) => angle === 180))} />
            <EditorialButton label="Xoay phải" compact variant="secondary"
              onPress={() => setIndex((previous) => (previous + 1) % count)} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

// React Native Web supports touch-action while the native gesture responder needs no CSS.
const dragStyle = Platform.OS === 'web'
  ? ({ touchAction: 'none', userSelect: 'none' } as ViewStyle)
  : undefined;

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: spacing.sm, backgroundColor: 'rgba(0,0,0,0.72)' },
  panel: { width: '100%', maxWidth: 760, alignSelf: 'center', backgroundColor: colors.surface,
    borderRadius: radius.lg, padding: spacing.sm, gap: spacing.xs },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  heading: { color: colors.ink, fontWeight: '700', fontSize: 18 },
  availability: { color: colors.muted, paddingVertical: spacing.xs },
  caption: { color: colors.muted, textAlign: 'center' },
});
