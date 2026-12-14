import React, { useEffect, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';

type Status = 'processing' | 'completed' | 'failed';
type Run = { started: number; status: Status; elapsed: number; estimate: number };
const estimates = new Map<string, number>();

/** Đo từ lúc gửi đến khi ảnh tải xong và học thời gian từ các lượt thành công. */
export function useTryOnProgress(key: string, defaultSeconds: number) {
  const current = useRef<Run | null>(null);
  const [run, setRun] = useState<Run | null>(null);

  function save(next: Run | null) {
    current.current = next;
    setRun(next);
  }

  function start() {
    save({ started: performance.now(), status: 'processing', elapsed: 0, estimate: estimates.get(key) ?? defaultSeconds });
  }

  function finish(status: 'completed' | 'failed') {
    const active = current.current;
    if (!active || active.status !== 'processing') return;
    const elapsed = (performance.now() - active.started) / 1000;
    if (status === 'completed' && elapsed > 0) {
      const previous = estimates.get(key);
      estimates.set(key, previous === undefined ? elapsed : previous * 0.7 + elapsed * 0.3);
    }
    save({ ...active, status, elapsed });
  }

  function resume() {
    const active = current.current;
    if (active?.status === 'failed') save({ ...active, status: 'processing' });
  }

  return { run, start, finish, resume, reset: () => save(null) };
}

/** Vẽ thanh sát đáy khung ảnh và dòng thời gian ở ngay phía dưới. */
export function TryOnProgress({ run }: { run: Run }) {
  const [elapsedNow, setElapsedNow] = useState(0);
  const width = useRef(new Animated.Value(0)).current;
  const elapsed = run.status === 'processing' ? elapsedNow : run.elapsed;
  const progress = run.status === 'completed' ? 1 : Math.min(0.97, elapsed / run.estimate);

  useEffect(() => {
    width.setValue(0);
    setElapsedNow(0);
  }, [run.started, width]);

  useEffect(() => {
    if (run.status !== 'processing') return;
    const tick = () => setElapsedNow((performance.now() - run.started) / 1000);
    tick();
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [run.started, run.status]);

  useEffect(() => {
    const animation = Animated.timing(width, { toValue: progress, duration: 180, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [progress, width]);

  const label = run.status === 'processing' ? `processing | ${elapsed.toFixed(1)}/${run.estimate.toFixed(1)}s`
    : run.status === 'completed' ? `completed | ${elapsed.toFixed(1)}s` : 'failed';
  return (
    <View style={styles.footer}>
      <View accessibilityRole="progressbar" accessibilityLabel="AI Try-On"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }} style={styles.track}>
        <Animated.View style={[styles.fill, { width: width.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
      </View>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { width: '100%', backgroundColor: '#24272B' },
  track: { width: '100%', height: 3, backgroundColor: '#393D42', overflow: 'hidden' },
  fill: { height: 3, backgroundColor: '#EF4444' },
  label: { paddingHorizontal: 8, height: 20, lineHeight: 20, color: '#E2E5E9', fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', textAlign: 'right' },
});
