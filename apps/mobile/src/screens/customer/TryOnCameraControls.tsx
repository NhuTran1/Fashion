import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EditorialButton } from '../../components/UiPrimitives';
import { captureDelays, useCaptureCountdown } from './useCaptureCountdown';

type Countdown = ReturnType<typeof useCaptureCountdown>;

/** Hiển thị lựa chọn hẹn giờ và hành động chụp hoặc hủy. */
export function TryOnCameraControls({ countdown, ready }: { countdown: Countdown; ready: boolean }) {
  const counting = countdown.remaining !== null;
  return (
    <View style={styles.controls}>
      {counting ? (
        <EditorialButton label="Hủy" variant="secondary" onPress={countdown.cancel} />
      ) : (
        <>
          <View accessibilityLabel="Hẹn giờ chụp" style={styles.options}>
            {captureDelays.map((delay) => (
              <EditorialButton
                key={delay}
                compact
                style={styles.option}
                label={delay === 0 ? 'Ngay' : `${delay}s`}
                variant={countdown.delay === delay ? 'primary' : 'secondary'}
                onPress={() => countdown.setDelay(delay)}
                disabled={countdown.capturing}
              />
            ))}
          </View>
          <EditorialButton
            label={countdown.capturing ? 'Đang chụp…' : 'Chụp ảnh'}
            style={styles.option}
            onPress={countdown.start}
            disabled={!ready || countdown.capturing}
          />
        </>
      )}
    </View>
  );
}

/** Đặt số đếm trên preview, bên ngoài dữ liệu ảnh. */
export function TryOnCountdownOverlay({ remaining }: { remaining: number | null }) {
  if (remaining === null) return null;
  return (
    <View pointerEvents="none" style={styles.overlay}>
      <Text accessibilityLiveRegion="polite" style={styles.number}>
        {remaining}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: { gap: 6, width: '100%' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: { minHeight: 44 },
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  number: {
    color: '#fff',
    fontSize: 52,
    fontWeight: '800',
    backgroundColor: '#17201CDD',
    textAlign: 'center',
    minWidth: 96,
    paddingHorizontal: 12,
    borderRadius: 16,
  },
});
