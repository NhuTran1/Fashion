import React, { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { fashionApi } from '../api/client';
import { colors, spacing } from '../theme/tokens';
import type { Product } from '../types/api';
import { EditorialButton } from './UiPrimitives';

type Frame = { angle: number; blob: Blob };
const FRAME_COUNT = 12;
const MAX_VIDEO_BYTES = 80 * 1024 * 1024;

/** Chờ trình duyệt đọc metadata hoặc đi tới khung hình được yêu cầu. */
function waitForVideo(video: HTMLVideoElement, event: 'loadedmetadata' | 'seeked', action: () => void) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener(event, handleReady);
      video.removeEventListener('error', handleError);
    };
    const handleReady = () => { cleanup(); resolve(); };
    const handleError = () => {
      cleanup();
      reject(new Error('Không đọc được video. Hãy thử MP4 H.264 hoặc WebM.'));
    };
    const timer = window.setTimeout(handleError, 6000);
    video.addEventListener(event, handleReady, { once: true });
    video.addEventListener('error', handleError, { once: true });
    try { action(); } catch { handleError(); }
  });
}

/** Tạo 12 ảnh JPG ở các mốc theo thời lượng của một vòng quay đều. */
async function extractFrames(file: File): Promise<Frame[]> {
  if (file.size === 0 || file.size > MAX_VIDEO_BYTES) throw new Error('Chọn video dưới 80 MB.');
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  try {
    await waitForVideo(video, 'loadedmetadata', () => { video.src = url; });
    if (!Number.isFinite(video.duration) || video.duration < 3 || video.duration > 60 || !video.videoWidth || !video.videoHeight) {
      throw new Error('Cắt video còn một vòng quay, dài từ 3 đến 60 giây.');
    }
    const scale = Math.min(960 / Math.max(video.videoWidth, video.videoHeight), 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Trình duyệt chưa hỗ trợ tách ảnh từ video.');
    const frames: Frame[] = [];
    for (let index = 0; index < FRAME_COUNT; index++) {
      const time = video.duration * index / FRAME_COUNT;
      await waitForVideo(video, 'seeked', () => { video.currentTime = Math.max(0.04, time); });
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.91));
      if (!blob) throw new Error('Không lưu được khung hình JPG từ video.');
      frames.push({ angle: index * 360 / FRAME_COUNT, blob });
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function SpinVideoImport({ product, onUpdated }: { product: Product; onUpdated: () => Promise<void> }) {
  const availableColors = [...new Set(product.variants.filter((variant) => variant.status === 'ACTIVE').map(({ color }) => color))];
  const [color, setColor] = useState(availableColors[0] ?? '');
  const [frames, setFrames] = useState<Frame[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!frames.length) { setPreviews([]); return; }
    const urls = [frames[0], frames[FRAME_COUNT / 2]].map(({ blob }) => URL.createObjectURL(blob));
    setPreviews(urls);
    return () => { urls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [frames]);

  if (Platform.OS !== 'web' || !availableColors.length) return null;

  const prepare = async (file: File) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    setStatus('Đang tách ảnh từ video…');
    setFrames([]);
    try {
      const extracted = await extractFrames(file);
      if (mounted.current) {
        setFrames(extracted);
        setStatus('Kiểm tra hai ảnh trước và sau rồi xác nhận tải lên.');
      }
    } catch (error) {
      if (mounted.current) {
        setStatus('');
        setError(error instanceof Error ? error.message : 'Không tách được video.');
      }
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const save = async () => {
    if (operation.current || !availableColors.includes(color) || !frames.length) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      const existing = await fashionApi.listAdminImages(product.id);
      const labels = new Set(existing.map(({ altText }) => altText.normalize('NFC').trim().toLowerCase()));
      const pending = frames.filter(({ angle }) => !labels.has(`${angle}° | ${color}`.normalize('NFC').toLowerCase()));
      for (const [index, { angle, blob }] of pending.entries()) {
        if (!mounted.current) break;
        const label = `${angle}° | ${color}`;
        setStatus(`Đang lưu ảnh ${index + 1}/${pending.length}…`);
        await fashionApi.uploadAdminImage(product.id, { blob, fileName: `360-${angle}.jpg`, mimeType: 'image/jpeg' }, label);
      }
      if (mounted.current) {
        if (pending.length) await onUpdated();
        setStatus(pending.length ? `Đã có đủ ${frames.length} góc cho màu ${color}.` :
          `Màu ${color} đã có đủ ${frames.length} góc. Ảnh hiện tại được giữ.`);
        setFrames([]);
      }
    } catch {
      if (mounted.current) {
        setStatus('');
        setError('Chưa lưu xong bộ ảnh. Bấm xác nhận lại để tiếp tục từ các góc còn thiếu.');
      }
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <View style={{ gap: spacing.sm, paddingVertical: spacing.sm }}>
      <Text style={{ color: colors.ink, fontWeight: '700' }}>Tạo bộ ảnh 360° từ video</Text>
      <Text style={{ color: colors.muted }}>
        Cắt clip vừa một vòng quay đều, bắt đầu ở mặt trước. Hệ thống tách 12 ảnh JPG ngay trong trình duyệt.
      </Text>
      <label>
        Màu sản phẩm{' '}
        <select value={color} onChange={(event) => setColor(event.currentTarget.value)} disabled={busy}>
          {availableColors.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
        aria-label="Chọn video 360°" disabled={busy} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void prepare(file);
        }} />
      {previews.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {previews.map((url, index) => (
            <figure key={url} style={{ margin: 0 }}>
              <img src={url} alt={index ? 'Ảnh mặt sau 180° từ video' : 'Ảnh mặt trước 0° từ video'}
                width={150} height={150} style={{ objectFit: 'contain' }} />
              <figcaption>{index ? 'Mặt sau · 180°' : 'Mặt trước · 0°'}</figcaption>
            </figure>
          ))}
        </View>
      ) : null}
      {status ? <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>{status}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
      {frames.length ? <EditorialButton label="Xác nhận tải bộ ảnh 360°" loading={busy}
        disabled={!availableColors.includes(color)} compact onPress={() => void save()} /> : null}
    </View>
  );
}
