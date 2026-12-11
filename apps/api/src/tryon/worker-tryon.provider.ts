import { Injectable } from '@nestjs/common';
import type {
  TryOnImage,
  TryOnProvider,
  TryOnProviderInput,
} from './tryon-provider';

/** Lấy địa chỉ gateway nội bộ của worker đang dùng cho Studio. */
export function tryOnWorkerBaseUrl(): string {
  return (
    process.env.AI_SERVICE_URL?.trim() || 'http://127.0.0.1:8000'
  ).replace(/\/$/, '');
}

/** Đọc thông báo lỗi ngắn từ giao thức worker hiện tại. */
export async function readTryOnWorkerDetail(
  response: Response,
): Promise<string | undefined> {
  try {
    const json = (await response.json()) as { detail?: unknown };
    if (typeof json.detail === 'string' && json.detail.length <= 240) {
      return json.detail;
    }
  } catch {
    // Worker có thể trả body không phải JSON.
  }
  return undefined;
}

/** Adapter tương thích với FastAPI Try-On Studio và worker CatVTON hiện tại. */
@Injectable()
export class WorkerTryOnProvider implements TryOnProvider {
  /** Chuyển yêu cầu nội bộ sang multipart và chuẩn hóa ảnh nhị phân hoặc biến thể JSON của worker. */
  async generate(
    input: TryOnProviderInput,
    signal: AbortSignal,
  ): Promise<readonly TryOnImage[]> {
    const { personImage, backgroundImage, garment, config } = input;
    const form = new FormData();
    form.append(
      'person_image',
      new Blob([new Uint8Array(personImage.bytes)], {
        type: personImage.contentType,
      }),
      personImage.filename,
    );
    if (backgroundImage) {
      form.append(
        'background_image',
        new Blob([new Uint8Array(backgroundImage.bytes)], {
          type: backgroundImage.contentType,
        }),
        backgroundImage.filename,
      );
    }
    if (garment.image) {
      form.append(
        'garment_image',
        new Blob([new Uint8Array(garment.image.bytes)], {
          type: garment.image.contentType,
        }),
        'garment.jpg',
      );
    }
    form.append('garment_type', config.garmentType);
    form.append('garment_name', garment.name);
    form.append('garment_color', garment.color);
    form.append('aspect_ratio', config.aspectRatio);
    form.append('prompt', config.prompt ?? '');

    const response = await fetch(`${tryOnWorkerBaseUrl()}/tryon/infer`, {
      method: 'POST',
      body: form,
      signal,
    });
    if (!response.ok) {
      const detail = await readTryOnWorkerDetail(response);
      throw new Error(detail || `AI worker HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await response.json()) as {
        images_base64?: string[];
        mime_type?: string;
      };
      return (data.images_base64 ?? [])
        .slice(0, 2)
        .map((image) => ({
          bytes: Buffer.from(image, 'base64'),
          contentType: data.mime_type || 'image/png',
        }))
        .filter(({ bytes }) => bytes.length > 0);
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length
      ? [{ bytes, contentType: contentType || 'image/png' }]
      : [];
  }
}
