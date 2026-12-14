import { useCallback, useEffect, useRef, useState } from 'react';

export const captureDelays = [0, 5, 10, 30] as const;

/** Giữ một deadline và khóa nút chụp cho tới khi camera trả ảnh. */
export function useCaptureCountdown(ready: boolean, capture: () => Promise<void>, checkReady: () => boolean) {
  const [delay, setDelay] = useState<(typeof captureDelays)[number]>(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [capturing, setCapturing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const latest = useRef({ ready, capture, checkReady });
  latest.current = { ready, capture, checkReady };

  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const cancel = useCallback(() => {
    clearTimer();
    setRemaining(null);
  }, [clearTimer]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  useEffect(() => {
    if (!ready) cancel();
  }, [ready, cancel]);

  /** Kiểm tra camera ở thời điểm bấm và tại deadline trước khi chụp đúng một ảnh. */
  function start() {
    if (timer.current !== null || busy.current || !latest.current.ready || !latest.current.checkReady())
      return;
    const deadline = Date.now() + delay * 1000;
    function tick() {
      if (!latest.current.ready || !latest.current.checkReady()) {
        cancel();
        return;
      }
      const milliseconds = deadline - Date.now();
      if (milliseconds > 0) {
        const seconds = Math.ceil(milliseconds / 1000);
        setRemaining(seconds);
        timer.current = setTimeout(tick, milliseconds - (seconds - 1) * 1000);
        return;
      }
      busy.current = true;
      cancel();
      setCapturing(true);
      void latest.current.capture().finally(() => {
        busy.current = false;
        if (mounted.current) setCapturing(false);
      });
    }
    tick();
  }

  return { delay, setDelay, remaining, capturing, cancel, start };
}
