import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

type Status = 'processing' | 'completed' | 'failed';
type Run = { started: number; status: Status; elapsed: number };

/** Đo thời gian thực tế từ lúc gửi đến khi tải xong ảnh. */
export function useTryOnProgress() {
  const current = useRef<Run | null>(null);
  const [run, setRun] = useState<Run | null>(null);

  function save(next: Run | null) {
    current.current = next;
    setRun(next);
  }

  /** Bắt đầu đo cho lần gửi hiện tại. */
  function start() {
    save({ started: performance.now(), status: 'processing', elapsed: 0 });
  }

  /** Chốt thời gian đã trôi qua tại lần hiển thị ảnh hoặc lỗi đầu tiên. */
  function finish(status: 'completed' | 'failed') {
    const active = current.current;
    if (active?.status !== 'processing') return;
    save({ ...active, status, elapsed: (performance.now() - active.started) / 1000 });
  }

  /** Tiếp tục đo khi người dùng kiểm tra lại cùng một job. */
  function resume() {
    const active = current.current;
    if (active?.status === 'failed') save({ ...active, status: 'processing' });
  }

  return { run, start, finish, resume, reset: () => save(null) };
}

/** Hiển thị thời gian đã trôi qua trong lúc chờ ảnh. */
export function TryOnProgress({ run }: { run: Run }) {
  const [elapsedNow, setElapsedNow] = useState(0);
  const elapsed = run.status === 'processing' ? elapsedNow : run.elapsed;

  useEffect(() => {
    if (run.status !== 'processing') return;
    const tick = () => setElapsedNow((performance.now() - run.started) / 1000);
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [run.started, run.status]);

  return (
    <View style={styles.footer}>
      <Text style={styles.label}>Thời gian đã trôi qua · {elapsed.toFixed(1)} giây</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { width: '100%', backgroundColor: '#24272B' },
  label: { paddingHorizontal: 8, height: 20, lineHeight: 20, color: '#E2E5E9', fontSize: 11,
    textAlign: 'right' },
});
