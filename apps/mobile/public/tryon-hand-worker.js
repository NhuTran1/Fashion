let model;

/** Nạp bundle dạng script để MediaPipe có thể tải WASM trong classic worker. */
async function createModel() {
  const cdn = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32';
  const response = await fetch(`${cdn}/vision_bundle.cjs`);
  if (!response.ok) throw new Error('Could not load MediaPipe');
  const script = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: 'text/javascript' }));
  self.exports = {};
  try {
    importScripts(script);
  } finally {
    URL.revokeObjectURL(script);
  }
  const { FilesetResolver, HandLandmarker } = self.exports;
  const files = await FilesetResolver.forVisionTasks(`${cdn}/wasm`);
  return HandLandmarker.createFromOptions(files, {
    baseOptions: {
      delegate: 'CPU',
      modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    },
    runningMode: 'IMAGE',
    numHands: 2,
  });
}

/** Đọc điểm tay trên đúng bitmap được gửi đi, theo hệ tọa độ chuẩn hóa. */
self.onmessage = async ({ data }) => {
  const { id, bitmap } = data;
  try {
    model ??= createModel().catch(error => {
      model = undefined;
      throw error;
    });
    const { landmarks } = (await model).detect(bitmap);
    const quantize = value => Math.round(Math.min(1, Math.max(0, value)) * 10000);
    self.postMessage({ id, hands: landmarks.map(hand => hand.map(({ x, y }) => [quantize(x), quantize(y)])) });
  } catch {
    self.postMessage({ id, hands: [] });
  } finally {
    bitmap.close();
  }
};
