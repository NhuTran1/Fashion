const MAX_EDGE = 1600;
const MIN_SHORT_EDGE = 200;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Kiểm tra video nguồn còn chạy, đủ dữ liệu và còn quyền dùng camera. */
export function isTryOnFrameReady(video: HTMLVideoElement | null): boolean {
  if (!video || document.hidden || video.paused || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return false;
  const stream = video.srcObject as MediaStream | null;
  return Boolean(stream?.getVideoTracks().some((track) => track.readyState === 'live' && !track.muted));
}

/** Kiểm tra nhanh frame quá tối, quá sáng hoặc thiếu chi tiết trước khi mã hóa. */
function hasVisibleDetail(frame: HTMLCanvasElement): boolean {
  const sample = document.createElement('canvas');
  sample.width = 64;
  sample.height = Math.max(8, Math.round(64 * frame.height / frame.width));
  const context = sample.getContext('2d');
  if (!context) return false;
  const { width, height } = sample;
  context.drawImage(frame, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const luminance = new Float32Array(width * height);
  let total = 0;
  let edges = 0;
  for (let i = 0; i < luminance.length; i += 1) {
    const offset = i * 4;
    const value = data[offset] * 0.2126 + data[offset + 1] * 0.7152 + data[offset + 2] * 0.0722;
    luminance[i] = value;
    total += value;
    if (i >= width) edges += Math.abs(value - luminance[i - width]);
    if (i % width !== 0) edges += Math.abs(value - luminance[i - 1]);
  }
  const mean = total / luminance.length;
  return mean >= 16 && mean <= 242 && edges / luminance.length >= 2;
}

/** Chụp pixel video gốc và trả kích thước JPEG sau khi áp dụng chế độ gương. */
export async function captureTryOnFrame(video: HTMLVideoElement, mirror: boolean) {
  const { videoWidth, videoHeight } = video;
  if (video.paused || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
    Math.min(videoWidth, videoHeight) < MIN_SHORT_EDGE) {
    throw new Error('Camera chưa có khung hình đủ kích thước. Hãy thử lại khi preview đã sẵn sàng.');
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(videoWidth, videoHeight));
  const frame = document.createElement('canvas');
  frame.width = Math.round(videoWidth * scale);
  frame.height = Math.round(videoHeight * scale);
  const context = frame.getContext('2d', { alpha: false });
  if (!context) throw new Error('Trình duyệt không thể chụp khung hình camera.');

  if (mirror) {
    context.translate(frame.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(video, 0, 0, frame.width, frame.height);
  if (!hasVisibleDetail(frame)) {
    throw new Error('Ảnh thiếu sáng hoặc chưa đủ rõ. Hãy điều chỉnh ánh sáng và chụp lại.');
  }

  const photo = await new Promise<Blob | null>((resolve) => frame.toBlob(resolve, 'image/jpeg', 0.92));
  if (!photo || photo.type !== 'image/jpeg' || photo.size > MAX_FILE_BYTES) {
    throw new Error('Không thể tạo ảnh JPEG phù hợp từ camera. Hãy thử chụp lại.');
  }
  return { blob: photo, width: frame.width, height: frame.height, fileName: 'camera-capture.jpg' };
}
