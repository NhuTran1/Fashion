import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import {
  BadRequestException,
  Inject,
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
import { TRY_ON_PROVIDER, type TryOnHandLandmarks, type TryOnProvider } from './tryon-provider';
import {
  readTryOnWorkerDetail,
  tryOnWorkerBaseUrl,
} from './worker-tryon.provider';
import { FashnColabProvider } from './fashn-colab.provider';

export type TryOnJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface TryOnConfigResponse {
  enabled: boolean;
  provider: 'fashn-colab-dev' | 'colab-gpu' | 'fastapi-local' | 'disabled';
  workerReady?: boolean;
  flatLayVariants?: { productId: string; variantId: string; imageId: string; category: 'tops' | 'bottoms' }[];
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
  handLandmarks?: TryOnHandLandmarks;
}

/** Chỉ giữ tối đa hai tay hợp lệ cùng vòng đời ảnh tạm. */
function parseHandLandmarks(raw: unknown): TryOnHandLandmarks | undefined {
  if (typeof raw !== 'string' || raw.length > 2048) return undefined;
  try {
    const hands: unknown = JSON.parse(raw);
    if (!Array.isArray(hands) || hands.length < 1 || hands.length > 2) return undefined;
    const valid = hands.every(hand => Array.isArray(hand) && hand.length === 21 && hand.every(point =>
      Array.isArray(point) && point.length === 2 && point.every(value =>
        Number.isInteger(value) && value >= 0 && value <= 10000)));
    return valid ? hands as TryOnHandLandmarks : undefined;
  } catch {
    return undefined;
  }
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
  private cleanup?: NodeJS.Timeout;

  constructor(
    private readonly database: DatabaseService,
    private readonly productStorage: LocalImageStorage,
    @Inject(TRY_ON_PROVIDER) private readonly provider: TryOnProvider,
  ) {}

  /** Dọn ảnh hết hạn định kỳ khi provider FASHN đang được dùng. */
  onModuleInit() {
    if (this.provider instanceof FashnColabProvider) {
      const prune = async () => { await this.pruneExpired(); await this.pruneOrphans(); };
      void prune();
      this.cleanup = setInterval(() => { void prune(); }, 30_000).unref();
    }
  }

  /** Dừng lịch dọn ảnh khi ứng dụng đóng. */
  onModuleDestroy() { clearInterval(this.cleanup); }

  /** Kiểm tra cờ TRYON_ENABLED (mặc định tắt hoàn toàn). */
  isEnabled(): boolean {
    return process.env.TRYON_ENABLED === 'true';
  }

  /** Thư mục lưu tạm ảnh người dùng, bối cảnh và kết quả Try-On. */
  private storageRoot(): string {
    return resolve(process.env.TRYON_STORAGE_DIR ?? 'storage/local/tryon-temp',
      this.provider instanceof FashnColabProvider ? 'fashn-colab-dev' : '.');
  }

  /** Thời hạn sống (TTL) tính bằng phút trước khi tự xóa ảnh tạm. */
  private ttlMinutes(): number {
    const raw = Number(process.env.TRYON_IMAGE_TTL_MINUTES ?? '30');
    return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 1440) : 30;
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
    const fashn = enabled && this.provider instanceof FashnColabProvider ? this.provider : undefined;
    const hasColab = Boolean(process.env.COLAB_VTON_URL?.trim());
    return {
      enabled,
      provider: !enabled
        ? 'disabled'
        : fashn ? 'fashn-colab-dev' : hasColab
          ? 'colab-gpu'
          : 'fastapi-local',
      consentVersion: 'v1',
      imageTtlMinutes: this.ttlMinutes(),
      supportedRatios: ['3:4', '9:16'],
      ...(fashn ? { workerReady: fashn.ready, flatLayVariants: fashn.assets.map(({ productId, variantId, imageId, category }) =>
        ({ productId, variantId, imageId, category })) } : {}),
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

  /** Dọn tệp ngẫu nhiên từ phiên FASHN cũ sau TTL, kể cả khi API đã khởi động lại. */
  private async pruneOrphans() {
    const root = this.storageRoot();
    const cutoff = Date.now() - this.ttlMinutes() * 60_000;
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    const retained = new Set([...this.tempPhotos.values()].map((item) => item.filePath));
    for (const job of this.jobs.values()) for (const result of job.results) retained.add(result.filePath);
    for (const entry of entries) {
      if (!entry.isFile() || !/^(?:person|bg|result-[01])-[a-f0-9-]{36}\.(?:png|jpg)$/.test(entry.name)) continue;
      const path = resolve(root, entry.name);
      if (retained.has(path)) continue;
      const info = await stat(path).catch(() => undefined);
      if (info && info.mtimeMs < cutoff) await rm(path, { force: true }).catch(() => undefined);
    }
  }

  /** Lưu ảnh tạm (ảnh mẫu người dùng hoặc bối cảnh tham chiếu) gắn chặt với userId và TTL. */
  async storeTempPhoto(
    userId: bigint,
    file: UploadedProductImage,
    consent: unknown,
    kind: 'person' | 'background',
    rawHandLandmarks?: unknown,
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
    const handLandmarks = kind === 'person' && this.provider instanceof FashnColabProvider
      ? parseHandLandmarks(rawHandLandmarks) : undefined;
    this.tempPhotos.set(key, {
      key,
      userId,
      filePath,
      contentType: IMAGE_MEDIA_TYPES[format],
      expiresAtMs,
      ...(handLandmarks ? { handLandmarks } : {}),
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

    const fashn = this.provider instanceof FashnColabProvider ? this.provider : undefined;
    if (fashn && !fashn.ready) throw new ServiceUnavailableException({ code: 'AI_WORKER_OFFLINE', message: 'AI Worker Offline.' });
    if (fashn && (dto.backgroundImageKey || dto.prompt?.trim())) {
      throw new BadRequestException('FASHN dev nhận ảnh người và ảnh trang phục. Hãy bỏ ảnh nền và prompt.');
    }
    const asset = fashn?.assets.find((item) => item.variantId === dto.variantId && item.productId === dto.productId);
    if (fashn && !asset) throw new BadRequestException('Cần xác nhận ảnh flat-lay cho biến thể này.');
    const garmentMeta = await this.lookupGarment(
      BigInt(dto.productId),
      BigInt(dto.variantId),
      asset,
    );
    if (asset && !garmentMeta.imageBytes) throw new BadRequestException('Ảnh flat-lay đã xác nhận không khả dụng.');

    const nowIso = new Date().toISOString();
    const jobId = randomUUID();
    const aspectRatio: TryOnAspectRatio = dto.aspectRatio ?? '3:4';
    const job: StoredTryOnJob = {
      id: jobId,
      userId,
      productId: dto.productId,
      variantId: dto.variantId,
      garmentType: asset ? (asset.category === 'tops' ? 'upper_body' : 'lower_body') : dto.garmentType,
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
      response = await fetch(`${tryOnWorkerBaseUrl()}/garment/extract`, {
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
      const detail = await readTryOnWorkerDetail(response);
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

  /** Đọc ảnh đã duyệt cho gateway hoặc ưu tiên ảnh cùng màu của biến thể cho provider khác. */
  private async lookupGarment(
    productId: bigint,
    variantId: bigint,
    asset?: { imageId: string; categorySlug: string },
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
          product: { status: 'ACTIVE', category: { status: 'ACTIVE', ...(asset ? { slug: asset.categorySlug } : {}) } },
        },
        select: {
          color: true,
          product: {
            select: {
              name: true,
              images: {
                ...(asset ? { where: { id: BigInt(asset.imageId) } } : {}),
                orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
                select: { storageKey: true, color: true },
              },
            },
          },
        },
      });
      if (!variant) {
        return { name: `Sản phẩm #${productId}`, color: 'Nguyên bản' };
      }
      const { images } = variant.product;
      const key = (images.find((image) => image.color === variant.color) ?? images[0])?.storageKey;
      const stored = key
        ? await this.productStorage.read(key).catch(() => undefined)
        : undefined;
      if (stored && asset) validateUpload({ originalname: key!, mimetype: stored.contentType, buffer: stored.bytes });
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

  /** Giao ảnh cho provider và chỉ công bố kết quả sau khi lưu đủ các biến thể. */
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
    const onProcessing = () => {
      job.status = 'processing';
      job.updatedAt = new Date().toISOString();
    };
    const queued = this.provider instanceof FashnColabProvider;
    if (!queued) onProcessing();

    const storedVariants: StoredResultVariant[] = [];
    try {
      const timeout = queued ? Math.max(0, Math.min(this.aiTimeoutMs(),
        job.expiresAtMs - Date.now(), person.expiresAtMs - Date.now())) : this.aiTimeoutMs();
      const photos = await this.provider.generate(
        {
          ...(queued ? { jobId: job.id, onProcessing } : {}),
          personImage: {
            bytes: await readFile(person.filePath),
            contentType: person.contentType,
            filename: basename(person.filePath),
            ...(person.handLandmarks ? { handLandmarks: person.handLandmarks } : {}),
          },
          backgroundImage: background
            ? {
                bytes: await readFile(background.filePath),
                contentType: background.contentType,
                filename: basename(background.filePath),
              }
            : undefined,
          garment: {
            name: garment.name,
            color: garment.color,
            image: garment.imageBytes
              ? {
                  bytes: garment.imageBytes,
                  contentType: garment.imageMime ?? 'image/jpeg',
                }
              : undefined,
          },
          config: {
            garmentType: job.garmentType,
            aspectRatio: job.aspectRatio,
            prompt: job.prompt,
          },
        },
        AbortSignal.timeout(Math.floor(timeout)),
      );
      const images = photos.filter(({ bytes }) => bytes.length > 0).slice(0, 2);
      if (images.length === 0) {
        throw new Error('Dịch vụ AI không trả về ảnh kết quả hợp lệ.');
      }
      if (job.expiresAtMs <= Date.now()) return;

      const root = this.storageRoot();
      await mkdir(root, { recursive: true });
      for (const [index, { bytes, contentType }] of images.entries()) {
        const filePath = resolve(root, `result-${index}-${job.id}.png`);
        storedVariants.push({ filePath, contentType });
        await writeFile(filePath, bytes);
      }
      if (job.expiresAtMs <= Date.now()) {
        throw new Error('Job Try-On đã hết hạn.');
      }

      job.results = storedVariants;
      job.status = 'completed';
      job.updatedAt = new Date().toISOString();
    } catch (error) {
      await Promise.all(
        storedVariants.map(({ filePath }) =>
          rm(filePath, { force: true }).catch(() => undefined),
        ),
      );
      job.status = 'failed';
      const rawMessage = error instanceof Error ? error.message : '';
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' ||
          error.name === 'AbortError' ||
          rawMessage.toLowerCase().includes('timeout'))
      ) {
        job.errorMessage =
          'Dịch vụ AI Try-On xử lý quá thời hạn. Vui lòng thử lại.';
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
