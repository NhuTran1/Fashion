import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { LocalImageStorage } from '../catalog/image-storage';
import {
  IMAGE_MEDIA_TYPES,
  validateUpload,
  type ImageFormat,
  type UploadedProductImage,
} from '../catalog/product-image-policy';
import { DatabaseService } from '../database/database.service';
import type {
  CreateTryOnJobDto,
  ExtractTargetMode,
  TryOnAspectRatio,
  TryOnGarmentType,
} from './tryon.dto';

export type TryOnJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface TryOnConfigResponse {
  enabled: boolean;
  provider: 'colab-gpu' | 'fastapi-local' | 'disabled';
  consentVersion: string;
  imageTtlMinutes: number;
  supportedRatios: readonly TryOnAspectRatio[];
}

export interface TryOnJobResponse {
  id: string;
  productId: string;
  variantId: string;
  garmentType: TryOnGarmentType;
  aspectRatio: TryOnAspectRatio;
  status: TryOnJobStatus;
  resultUrls?: string[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedGarmentResponse {
  imageBase64: string;
  mimeType: string;
  dataUri: string;
}

interface StoredTempPhoto {
  key: string;
  userId: bigint;
  filePath: string;
  contentType: string;
  expiresAtMs: number;
}

interface StoredResultVariant {
  filePath: string;
  contentType: string;
}

interface StoredTryOnJob {
  id: string;
  userId: bigint;
  productId: string;
  variantId: string;
  garmentType: TryOnGarmentType;
  aspectRatio: TryOnAspectRatio;
  prompt?: string;
  status: TryOnJobStatus;
  results: StoredResultVariant[];
  errorMessage?: string;
  expiresAtMs: number;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_AI_TIMEOUT_MS = 240_000;

/**
 * Dịch vụ điều phối AI Virtual Try-On & Tách trang phục Ghost Mannequin.
 * Luôn cô lập khỏi giỏ hàng/đơn hàng (AC-14), kiểm tra consent và ownership theo userId.
 */
@Injectable()
export class TryOnService {
  private readonly tempPhotos = new Map<string, StoredTempPhoto>();
  private readonly jobs = new Map<string, StoredTryOnJob>();

  constructor(
    private readonly database: DatabaseService,
    private readonly productStorage: LocalImageStorage,
  ) {}

  /** Kiểm tra cờ TRYON_ENABLED (mặc định tắt hoàn toàn). */
  isEnabled(): boolean {
    return process.env.TRYON_ENABLED === 'true';
  }

  /** Thư mục lưu tạm ảnh người dùng, bối cảnh và kết quả Try-On. */
  private storageRoot(): string {
    return resolve(process.env.TRYON_STORAGE_DIR ?? 'storage/local/tryon-temp');
  }

  /** Thời hạn sống (TTL) tính bằng phút trước khi tự xóa ảnh tạm. */
  private ttlMinutes(): number {
    const raw = Number(process.env.TRYON_IMAGE_TTL_MINUTES ?? '30');
    return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 1440) : 30;
  }

  /** URL worker FastAPI nội bộ nối tới Colab GPU hoặc local worker. */
  private aiBaseUrl(): string {
    return (
      process.env.AI_SERVICE_URL?.trim() || 'http://127.0.0.1:8000'
    ).replace(/\/$/, '');
  }

  /** Giới hạn timeout chờ suy luận AI (mặc định 240 giây để Colab T4 khởi động không bị ngắt sớm). */
  private aiTimeoutMs(): number {
    const raw = Number(
      process.env.TRYON_AI_TIMEOUT_MS ?? DEFAULT_AI_TIMEOUT_MS,
    );
    return Number.isFinite(raw) && raw >= 5000 ? raw : DEFAULT_AI_TIMEOUT_MS;
  }

  /** Trả cấu hình khả dụng của tính năng AI Try-On cho ứng dụng khách. */
  getConfig(): TryOnConfigResponse {
    const enabled = this.isEnabled();
    const hasColab = Boolean(process.env.COLAB_VTON_URL?.trim());
    return {
      enabled,
      provider: !enabled
        ? 'disabled'
        : hasColab
          ? 'colab-gpu'
          : 'fastapi-local',
      consentVersion: 'v1',
      imageTtlMinutes: this.ttlMinutes(),
      supportedRatios: ['3:4', '9:16'],
    };
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException({
        code: 'TRYON_DISABLED',
        message: 'Tính năng thử đồ AI hiện đang tắt (TRYON_ENABLED=false).',
      });
    }
  }

  /** Dọn các ảnh tạm và kết quả job đã hết TTL trên đĩa và bộ nhớ. */
  private async pruneExpired(): Promise<void> {
    const now = Date.now();
    for (const [key, item] of this.tempPhotos.entries()) {
      if (item.expiresAtMs <= now) {
        this.tempPhotos.delete(key);
        await rm(item.filePath, { force: true }).catch(() => undefined);
      }
    }
    for (const [id, job] of this.jobs.entries()) {
      if (job.expiresAtMs <= now) {
        this.jobs.delete(id);
        for (const variant of job.results) {
          await rm(variant.filePath, { force: true }).catch(() => undefined);
        }
      }
    }
  }

  /** Lưu ảnh tạm (ảnh mẫu người dùng hoặc bối cảnh tham chiếu) gắn chặt với userId và TTL. */
  async storeTempPhoto(
    userId: bigint,
    file: UploadedProductImage,
    consent: unknown,
    kind: 'person' | 'background',
  ): Promise<{ key: string; expiresAt: string }> {
    this.assertEnabled();
    await this.pruneExpired();

    if (kind === 'person') {
      const accepted = consent === true || consent === 'true';
      if (!accepted) {
        throw new BadRequestException(
          'Cần xác nhận đồng ý xử lý ảnh tạm thời (consent=true) trước khi tải lên.',
        );
      }
    }

    const format: ImageFormat = validateUpload(file);
    const ext = format === 'png' ? 'png' : 'jpg';
    const prefix = kind === 'background' ? 'bg' : 'person';
    const key = `${prefix}-${randomUUID()}.${ext}`;

    const root = this.storageRoot();
    await mkdir(root, { recursive: true });
    const filePath = resolve(root, key);
    await writeFile(filePath, file.buffer);

    const expiresAtMs = Date.now() + this.ttlMinutes() * 60_000;
    this.tempPhotos.set(key, {
      key,
      userId,
      filePath,
      contentType: IMAGE_MEDIA_TYPES[format],
      expiresAtMs,
    });

    return {
      key,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  /** Khởi tạo job bất đồng bộ tạo 2 biến thể ảnh thử đồ, trả HTTP 202. */
  async createJob(
    userId: bigint,
    dto: CreateTryOnJobDto,
  ): Promise<TryOnJobResponse> {
    this.assertEnabled();
    await this.pruneExpired();

    const person = this.tempPhotos.get(dto.personImageKey);
    if (
      !person ||
      person.userId !== userId ||
      person.expiresAtMs <= Date.now()
    ) {
      throw new NotFoundException(
        'Ảnh mẫu nhân vật không tồn tại hoặc đã hết hạn.',
      );
    }

    let background: StoredTempPhoto | undefined;
    if (dto.backgroundImageKey) {
      const foundBg = this.tempPhotos.get(dto.backgroundImageKey);
      if (
        !foundBg ||
        foundBg.userId !== userId ||
        foundBg.expiresAtMs <= Date.now()
      ) {
        throw new NotFoundException(
          'Ảnh bối cảnh tham chiếu không tồn tại hoặc đã hết hạn.',
        );
      }
      background = foundBg;
    }

    const garmentMeta = await this.lookupGarment(
      BigInt(dto.productId),
      BigInt(dto.variantId),
    );

    const nowIso = new Date().toISOString();
    const jobId = randomUUID();
    const aspectRatio: TryOnAspectRatio = dto.aspectRatio ?? '3:4';
    const job: StoredTryOnJob = {
      id: jobId,
      userId,
      productId: dto.productId,
      variantId: dto.variantId,
      garmentType: dto.garmentType,
      aspectRatio,
      prompt: dto.prompt?.trim() || undefined,
      status: 'queued',
      results: [],
      expiresAtMs: Date.now() + this.ttlMinutes() * 60_000,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.jobs.set(jobId, job);

    void this.processJob(job, person, background, garmentMeta);
    return this.serializeJob(job);
  }

  /** Đọc trạng thái job thử đồ của đúng chủ sở hữu. */
  async getJob(userId: bigint, jobId: string): Promise<TryOnJobResponse> {
    this.assertEnabled();
    await this.pruneExpired();
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== userId) {
      throw new NotFoundException();
    }
    return this.serializeJob(job);
  }

  /** Trả bytes ảnh kết quả theo chỉ số biến thể (0 hoặc 1), kiểm tra chặt chủ sở hữu. */
  async readResult(
    userId: bigint,
    jobId: string,
    index = 0,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    this.assertEnabled();
    await this.pruneExpired();
    const job = this.jobs.get(jobId);
    const variant = job?.results[index];
    if (!job || job.userId !== userId || !variant) {
      throw new NotFoundException();
    }
    const bytes = await readFile(variant.filePath).catch(() => undefined);
    if (!bytes) throw new NotFoundException();
    return { bytes, contentType: variant.contentType };
  }

  /** Gọi worker AI để tách trang phục thành ảnh Ghost Mannequin nền trắng cho Admin Catalog. */
  async extractGarmentGhostMannequin(
    file: UploadedProductImage,
    targetMode: ExtractTargetMode = 'full',
    prompt?: string,
  ): Promise<ExtractedGarmentResponse> {
    this.assertEnabled();
    const format: ImageFormat = validateUpload(file);

    const form = new FormData();
    form.append(
      'image',
      new Blob([new Uint8Array(file.buffer)], {
        type: IMAGE_MEDIA_TYPES[format],
      }),
      `source.${format === 'png' ? 'png' : 'jpg'}`,
    );
    form.append('target_mode', targetMode);
    form.append('prompt', prompt?.trim() ?? '');

    let response: Response;
    try {
      response = await fetch(`${this.aiBaseUrl()}/garment/extract`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(this.aiTimeoutMs()),
      });
    } catch {
      throw new ServiceUnavailableException(
        'Dịch vụ AI tách trang phục chưa phản hồi. Kiểm tra worker FastAPI và Colab GPU.',
      );
    }

    if (!response.ok) {
      const detail = await this.readSafeWorkerDetail(response);
      throw new ServiceUnavailableException(
        detail ||
          `AI worker không thể tách trang phục (HTTP ${response.status}).`,
      );
    }

    const payload = (await response.json()) as {
      image_base64?: string;
      mime_type?: string;
    };
    if (!payload.image_base64) {
      throw new ServiceUnavailableException(
        'Dịch vụ AI trả về dữ liệu ảnh tách trống.',
      );
    }
    const mimeType = payload.mime_type || 'image/png';
    return {
      imageBase64: payload.image_base64,
      mimeType,
      dataUri: `data:${mimeType};base64,${payload.image_base64}`,
    };
  }

  private serializeJob(job: StoredTryOnJob): TryOnJobResponse {
    return {
      id: job.id,
      productId: job.productId,
      variantId: job.variantId,
      garmentType: job.garmentType,
      aspectRatio: job.aspectRatio,
      status: job.status,
      ...(job.status === 'completed'
        ? {
            resultUrls: job.results.map(
              (_, idx) => `/api/v1/tryon/jobs/${job.id}/result/${idx}`,
            ),
          }
        : {}),
      ...(job.errorMessage ? { errorMessage: job.errorMessage } : {}),
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  private async lookupGarment(
    productId: bigint,
    variantId: bigint,
  ): Promise<{
    name: string;
    color: string;
    imageBytes?: Buffer;
    imageMime?: string;
  }> {
    if (!process.env.DATABASE_URL) {
      return { name: `Sản phẩm #${productId}`, color: 'Nguyên bản' };
    }
    try {
      const variant = await this.database.client.productVariant.findFirst({
        where: {
          id: variantId,
          productId,
          status: 'ACTIVE',
          product: { status: 'ACTIVE', category: { status: 'ACTIVE' } },
        },
        select: {
          color: true,
          product: {
            select: {
              name: true,
              images: {
                take: 1,
                orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
                select: { storageKey: true },
              },
            },
          },
        },
      });
      if (!variant) {
        return { name: `Sản phẩm #${productId}`, color: 'Nguyên bản' };
      }
      const key = variant.product.images[0]?.storageKey;
      const stored = key
        ? await this.productStorage.read(key).catch(() => undefined)
        : undefined;
      return {
        name: variant.product.name,
        color: variant.color,
        imageBytes: stored?.bytes,
        imageMime: stored?.contentType,
      };
    } catch {
      return { name: `Sản phẩm #${productId}`, color: 'Nguyên bản' };
    }
  }

  private async readSafeWorkerDetail(
    response: Response,
  ): Promise<string | undefined> {
    try {
      const json = (await response.json()) as { detail?: unknown };
      if (typeof json.detail === 'string' && json.detail.length <= 240) {
        return json.detail;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    return undefined;
  }

  private async processJob(
    job: StoredTryOnJob,
    person: StoredTempPhoto,
    background: StoredTempPhoto | undefined,
    garment: {
      name: string;
      color: string;
      imageBytes?: Buffer;
      imageMime?: string;
    },
  ): Promise<void> {
    job.status = 'processing';
    job.updatedAt = new Date().toISOString();

    try {
      const personBytes = await readFile(person.filePath);
      const form = new FormData();
      form.append(
        'person_image',
        new Blob([new Uint8Array(personBytes)], { type: person.contentType }),
        basename(person.filePath),
      );
      if (background) {
        const bgBytes = await readFile(background.filePath);
        form.append(
          'background_image',
          new Blob([new Uint8Array(bgBytes)], { type: background.contentType }),
          basename(background.filePath),
        );
      }
      if (garment.imageBytes) {
        form.append(
          'garment_image',
          new Blob([new Uint8Array(garment.imageBytes)], {
            type: garment.imageMime ?? 'image/jpeg',
          }),
          'garment.jpg',
        );
      }
      form.append('garment_type', job.garmentType);
      form.append('garment_name', garment.name);
      form.append('garment_color', garment.color);
      form.append('aspect_ratio', job.aspectRatio);
      form.append('prompt', job.prompt ?? '');

      const response = await fetch(`${this.aiBaseUrl()}/tryon/infer`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(this.aiTimeoutMs()),
      });
      if (!response.ok) {
        const detail = await this.readSafeWorkerDetail(response);
        throw new Error(detail || `AI worker HTTP ${response.status}`);
      }

      const contentType = response.headers.get('content-type') || '';
      const root = this.storageRoot();
      await mkdir(root, { recursive: true });

      const storedVariants: StoredResultVariant[] = [];
      if (contentType.includes('application/json')) {
        const data = (await response.json()) as {
          images_base64?: string[];
          mime_type?: string;
        };
        const mime = data.mime_type || 'image/png';
        const list = (data.images_base64 ?? []).slice(0, 2);
        for (let idx = 0; idx < list.length; idx += 1) {
          const buf = Buffer.from(list[idx], 'base64');
          if (buf.length === 0) continue;
          const resultPath = resolve(root, `result-${idx}-${job.id}.png`);
          await writeFile(resultPath, buf);
          storedVariants.push({ filePath: resultPath, contentType: mime });
        }
      } else {
        const raw = Buffer.from(await response.arrayBuffer());
        if (raw.length > 0) {
          const resultPath = resolve(root, `result-0-${job.id}.png`);
          await writeFile(resultPath, raw);
          storedVariants.push({
            filePath: resultPath,
            contentType: contentType || 'image/png',
          });
        }
      }

      if (storedVariants.length === 0) {
        throw new Error('Dịch vụ AI không trả về ảnh kết quả hợp lệ.');
      }

      job.results = storedVariants;
      job.status = 'completed';
      job.updatedAt = new Date().toISOString();
    } catch (error) {
      job.status = 'failed';
      const rawMessage = error instanceof Error ? error.message : '';
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' ||
          error.name === 'AbortError' ||
          rawMessage.toLowerCase().includes('timeout'))
      ) {
        job.errorMessage =
          'Colab GPU xử lý quá 240 giây (timeout). Hãy kiểm tra tab Colab vẫn đang chạy hoặc chạy thử lại lần 2 (nhanh hơn lần đầu).';
      } else {
        job.errorMessage =
          rawMessage && rawMessage.length <= 220
            ? rawMessage
            : 'Dịch vụ AI Try-On tạm không phản hồi; luồng mua hàng vẫn hoạt động bình thường.';
      }
      job.updatedAt = new Date().toISOString();
    }
  }
}
