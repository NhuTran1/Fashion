import { createTryOnPoseLandmarker } from './liveTryOnCamera.web';

export const personPhotoMaxBytes = 5 * 1024 * 1024;
const maxPixels = 16_000_000;
type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type PersonPhoto = { blob: Blob; width: number; height: number; fileName: string };

/** Nhận diện định dạng từ chữ ký file, kể cả khi hệ điều hành không cung cấp MIME. */
function photoMime(data: DataView): PhotoMime | undefined {
  if (data.byteLength < 12) return undefined;
  if (data.getUint16(0) === 0xffd8 && data.getUint8(2) === 0xff) return 'image/jpeg';
  if (data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a) return 'image/png';
  if (data.getUint32(0) === 0x52494646 && data.getUint32(8) === 0x57454250) return 'image/webp';
}

/** Đọc thẻ orientation trong TIFF của JPEG/PNG để quyết định có cần mã hóa lại. */
function rotatedExif(data: DataView, offset: number, end: number): boolean {
  if (offset + 8 > end) return false;
  const order = data.getUint16(offset);
  if (order !== 0x4949 && order !== 0x4d4d) return false;
  const little = order === 0x4949;
  if (data.getUint16(offset + 2, little) !== 42) return false;
  const ifd = offset + data.getUint32(offset + 4, little);
  if (ifd + 2 > end) return false;
  const count = data.getUint16(ifd, little);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) break;
    if (data.getUint16(entry, little) === 0x0112 && data.getUint16(entry + 2, little) === 3 &&
        data.getUint32(entry + 4, little) === 1) {
      const orientation = data.getUint16(entry + 8, little);
      return orientation >= 2 && orientation <= 8;
    }
  }
  return false;
}

/** Tìm metadata EXIF trước dữ liệu JPEG hoặc trong chunk eXIf của PNG. */
function needsOrientation(data: DataView, mime: PhotoMime): boolean {
  if (mime === 'image/jpeg') {
    let at = 2;
    while (at + 4 <= data.byteLength && data.getUint8(at) === 0xff) {
      const marker = data.getUint8(at + 1);
      if (marker === 0xff) { at += 1; continue; }
      if (marker === 0xda || marker === 0xd9) break;
      const length = data.getUint16(at + 2);
      const end = at + 2 + length;
      if (length < 2 || end > data.byteLength) break;
      if (marker === 0xe1 && length >= 8 && data.getUint32(at + 4) === 0x45786966 &&
          data.getUint16(at + 8) === 0 && rotatedExif(data, at + 10, end)) return true;
      at = end;
    }
  } else if (mime === 'image/png') {
    for (let at = 8; at + 12 <= data.byteLength;) {
      const end = at + 8 + data.getUint32(at);
      if (end + 4 > data.byteLength) break;
      if (data.getUint32(at + 4) === 0x65584966 && rotatedExif(data, at + 8, end)) return true;
      at = end + 4;
    }
  }
  return false;
}

/** Mã hóa ảnh đã sửa hướng hoặc vượt giới hạn, giữ tỷ lệ và ưu tiên giữ kích thước. */
async function encodePersonPhoto(bitmap: ImageBitmap, preferPng: boolean): Promise<PersonPhoto> {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Trình duyệt không thể chuẩn hóa ảnh.');
  let scale = Math.min(1, Math.sqrt(maxPixels / (bitmap.width * bitmap.height)));
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const width = Math.max(1, Math.floor(bitmap.width * scale));
      const height = Math.max(1, Math.floor(bitmap.height * scale));
      canvas.width = width;
      canvas.height = height;
      context.drawImage(bitmap, 0, 0, width, height);
      if (preferPng && attempt === 0) {
        const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (png?.type === 'image/png' && png.size <= personPhotoMaxBytes) {
          return { blob: png, width, height, fileName: 'person-photo.png' };
        }
      }
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      for (const quality of [0.94, 0.86, 0.76]) {
        const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (jpeg?.type === 'image/jpeg' && jpeg.size <= personPhotoMaxBytes) {
          return { blob: jpeg, width, height, fileName: 'person-photo.jpg' };
        }
      }
      scale *= 0.8;
    }
    throw new Error('Không thể chuẩn bị ảnh trong giới hạn 5 MiB. Hãy chọn file khác.');
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Chuẩn bị đúng blob sẽ hiển thị, tải xuống và gửi tới API JPEG/PNG hiện có. */
export async function preparePersonPhoto(file: File): Promise<PersonPhoto> {
  const data = new DataView(await file.arrayBuffer());
  const mime = photoMime(data);
  if (!mime) throw new Error('Hãy chọn ảnh JPEG, PNG hoặc WebP hợp lệ.');
  const blob = file.type === mime ? file : file.slice(0, file.size, mime);
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('Không đọc được nội dung ảnh. Hãy thử một file JPEG, PNG hoặc WebP khác.');
  });
  try {
    const { width, height } = bitmap;
    if (mime !== 'image/webp' && file.size <= personPhotoMaxBytes && width * height <= maxPixels &&
        !needsOrientation(data, mime)) {
      return { blob, width, height, fileName: mime === 'image/png' ? 'person-photo.png' : 'person-photo.jpg' };
    }
    return await encodePersonPhoto(bitmap, mime === 'image/png' || mime === 'image/webp');
  } finally {
    bitmap.close();
  }
}

/** Đánh giá một lần trên ảnh gửi đi, tách khỏi tracker video và luôn giải phóng model. */
export async function checkPersonFraming(blob: Blob, signal: AbortSignal): Promise<boolean | null> {
  const model = await createTryOnPoseLandmarker('IMAGE', 'CPU');
  try {
    if (signal.aborted) return null;
    const bitmap = await createImageBitmap(blob);
    const sample = document.createElement('canvas');
    try {
      const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
      sample.width = Math.max(1, Math.round(bitmap.width * scale));
      sample.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = sample.getContext('2d');
      if (!context || signal.aborted) return null;
      context.drawImage(bitmap, 0, 0, sample.width, sample.height);
      const landmarks = model.detect(sample).landmarks[0];
      return !!landmarks && [11, 12, 23, 24].every((index) => {
        const point = landmarks[index];
        return point && point.visibility >= 0.5 && point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1;
      });
    } finally {
      bitmap.close();
      sample.width = sample.height = 0;
    }
  } finally {
    model.close();
  }
}
