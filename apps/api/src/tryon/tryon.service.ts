import { randomUUID } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  HttpException,
  HttpStatus,
  UnprocessableEntityException,
  type OnModuleInit,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { LocalImageStorage } from '../catalog/image-storage';
import {
  IMAGE_MEDIA_TYPES,
  validateImageContent,
  validateUpload,
  type ImageFormat,
  type UploadedProductImage,
} from '../catalog/product-image-policy';
import { DatabaseService } from '../database/database.service';
import { FashnColabProvider, usesFashn } from './fashn-colab.provider';
import type { TryOnHandLandmarks } from './tryon-provider';
import type {
  CreateTryOnJobDto,
  ExtractTargetMode,
  TryOnAspectRatio,
  TryOnGarmentType,
} from './tryon.dto';

export type TryOnJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface TryOnConfigResponse {
  enabled: boolean;
  provider: 'fashn-gpu' | 'fashn-colab-dev' | 'catvton' | 'disabled';
  workerReady?: boolean;
  flatLayVariants?: { productId: string; variantId: string; imageId: string; category: 'tops' | 'bottoms' }[];
  readiness:
    'ready' | 'feature_disabled' | 'worker_unreachable' | 'model_not_ready';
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
  kind: 'person' | 'background';
  handLandmarks?: TryOnHandLandmarks;
  userId: bigint;
  filePath: string;
  contentType: string;
  expiresAtMs: number;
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
  personImageKey: string;
  backgroundImageKey?: string;
  prompt?: string;
  abort: AbortController;
  id: string;
  userId: bigint;
  productId: string;
  variantId: string;
  garmentType: TryOnGarmentType;
  aspectRatio: TryOnAspectRatio;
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
export class TryOnService implements OnModuleInit, OnModuleDestroy {
  private readonly tempPhotos = new Map<string, StoredTempPhoto>();
  private readonly jobs = new Map<string, StoredTryOnJob>();
  private readonly recentAttempts = new Map<bigint, number[]>();
  private jobQueue = Promise.resolve();
  private cleanupTimer?: NodeJS.Timeout;

  /** Lên lịch dọn ảnh hết hạn, kể cả ảnh còn sót sau khi tiến trình khởi động lại. */
  onModuleInit(): void {
    this.cleanupTimer = setInterval(
      () =>
        void this.pruneExpired()
          .then(() => this.pruneOrphanFiles())
          .catch(() => undefined),
      60_000,
    );
    this.cleanupTimer.unref();
  }

  /** Hủy các lượt AI còn chạy khi API đóng. */
  onModuleDestroy(): void {
    clearInterval(this.cleanupTimer);
    for (const job of this.jobs.values()) job.abort.abort();
  }

  constructor(
    private readonly database: DatabaseService,
    private readonly productStorage: LocalImageStorage,
    private readonly gateway: FashnColabProvider,
  ) {}

  /** Kiểm tra cờ TRYON_ENABLED (mặc định tắt hoàn toàn). */
  isEnabled(): boolean {
    return process.env.TRYON_ENABLED === 'true';
  }

  /** Thư mục lưu tạm ảnh người dùng, bối cảnh và kết quả Try-On. */
  private storageRoot(): string {
    return resolve(
      __dirname,
      '../../../../',
      process.env.TRYON_STORAGE_DIR || 'storage/local/tryon',
    );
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

  /** Kiểm tra worker đã nạp mô hình trước khi công bố tính năng. */
  async getConfig(): Promise<TryOnConfigResponse> {
    if (usesFashn()) {
      const ready = this.gateway.ready;
      return {
        enabled: ready,
        provider: 'fashn-colab-dev',
        readiness: ready ? 'ready' : 'worker_unreachable',
        workerReady: ready,
        flatLayVariants: this.gateway.assets.map(({ productId, variantId, imageId, category }) => ({
          productId, variantId, imageId, category,
        })),
        consentVersion: 'v1',
        imageTtlMinutes: this.ttlMinutes(),
        supportedRatios: ['3:4', '9:16'],
      };
    }

    let readiness: TryOnConfigResponse['readiness'] = 'feature_disabled';
    if (this.isEnabled()) {
      readiness = 'worker_unreachable';
      try {
        const response = await fetch(`${this.aiBaseUrl()}/health`, {
          signal: AbortSignal.timeout(2000),
        });
        const health = response.ok
          ? ((await response.json()) as { tryon_ready?: boolean })
          : undefined;
        if (health)
          readiness = health.tryon_ready === true ? 'ready' : 'model_not_ready';
      } catch {
        // Khi worker mất kết nối, luồng cửa hàng vẫn hoạt động.
      }
    }
    const enabled = readiness === 'ready';
    return {
      enabled,
      readiness,
      provider: enabled ? (this.allowsReferenceOptions() ? 'catvton' : 'fashn-gpu') : 'disabled',
      consentVersion: 'v1',
      imageTtlMinutes: this.ttlMinutes(),
      supportedRatios: ['3:4', '9:16'],
    };
  }

  /** Chỉ xử lý ảnh nền và prompt với FastAPI chạy chế độ CatVTON. */
  allowsReferenceOptions(): boolean {
    return this.isEnabled() && process.env.TRYON_PROVIDER?.trim() === 'catvton';
  }

  private workerHeaders(): Record<string, string> {
    const token = process.env.AI_SERVICE_TOKEN;
    return token ? { 'X-AI-Token': token } : {};
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException({
        code: 'TRYON_DISABLED',
        message: 'Tính năng thử đồ AI hiện đang tắt (TRYON_ENABLED=false).',
      });
    }
  }

  /** Xóa ảnh và job quá hạn trong bộ nhớ và dọn tệp cũ sau khi API khởi động lại. */
  private async pruneExpired(): Promise<void> {
    const now = Date.now();
    for (const [key, item] of this.tempPhotos) {
      if (item.expiresAtMs <= now) await this.removePhoto(key, item);
    }
    for (const [id, job] of this.jobs) {
      if (job.expiresAtMs <= now) await this.removeJob(id, job);
    }
    for (const [userId, attempts] of this.recentAttempts) {
      if (attempts.every((at) => now - at >= 3_600_000))
        this.recentAttempts.delete(userId);
    }
  }

  /** Dọn ảnh của phiên trước mà không đụng đến file ngoài thư mục Try-On. */
  private async pruneOrphanFiles(): Promise<void> {
    const root = this.storageRoot();
    const entries = await readdir(root, { withFileTypes: true }).catch(
      () => [],
    );
    const cutoff = Date.now() - this.ttlMinutes() * 60_000;
    for (const entry of entries) {
      if (
        !entry.isFile() ||
        !/^(?:person-|bg-|result-[01]-)[a-f0-9-]{36}\.(?:jpg|png)$/.test(
          entry.name,
        )
      )
        continue;
      const jobId = entry.name.startsWith('result-')
        ? entry.name.slice(9, -4)
        : undefined;
      if (this.tempPhotos.has(entry.name) || (jobId && this.jobs.has(jobId)))
        continue;
      const path = resolve(root, entry.name);
      const info = await stat(path).catch(() => undefined);
      if (info && info.mtimeMs < cutoff) await rm(path, { force: true });
    }
  }

  private async removeJob(id: string, job: StoredTryOnJob): Promise<void> {
    job.abort.abort();
    this.jobs.delete(id);
    await Promise.all(
      job.results.map((result) => rm(result.filePath, { force: true })),
    );
  }

  private async removePhoto(
    key: string,
    person: StoredTempPhoto,
  ): Promise<void> {
    this.tempPhotos.delete(key);
    await Promise.all([
      rm(person.filePath, { force: true }),
      ...Array.from(this.jobs.values())
        .filter((job) => (job.personImageKey === key || job.backgroundImageKey === key))
        .map((job) => this.removeJob(job.id, job)),
    ]);
  }

  /** Cho phép chủ ảnh xóa ảnh và tất cả kết quả tạo từ ảnh đó. */
  async deletePhoto(userId: bigint, key: string): Promise<void> {
    const photo = this.tempPhotos.get(key);
    if (!photo || photo.userId !== userId) throw new NotFoundException();
    await this.removePhoto(key, photo);
  }

  /** Cho phép chủ job xóa riêng kết quả, giữ ảnh gốc để thử tiếp. */
  async deleteJob(userId: bigint, id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.userId !== userId) throw new NotFoundException();
    await this.removeJob(id, job);
  }

  /** Lưu ảnh tạm (ảnh mẫu người dùng hoặc bối cảnh tham chiếu) gắn chặt với userId và TTL. */
  async storeTempPhoto(
    userId: bigint,
    file: UploadedProductImage,
    consent: unknown,
    kind: StoredTempPhoto['kind'] = 'person',
    rawHandLandmarks?: unknown,
  ): Promise<{ key: string; expiresAt: string }> {
    this.assertEnabled();
    if (!(await this.getConfig()).enabled) {
      throw new ServiceUnavailableException(
        'Worker thử đồ chưa sẵn sàng nhận ảnh.',
      );
    }
    await this.pruneExpired();

    if (consent !== true && consent !== 'true') {
      throw new BadRequestException(
        'Cần đồng ý xử lý ảnh tạm thời trước khi tải lên.',
      );
    }

    const format: ImageFormat = validateUpload(file);
    const root = this.storageRoot();
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (
      Array.from(this.tempPhotos.values()).filter(
        (photo) => photo.userId === userId,
      ).length >= 5
    ) {
      throw new HttpException(
        'Bạn đã lưu tối đa 5 ảnh tạm. Hãy xóa ảnh cũ để tiếp tục.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const ext = format === 'png' ? 'png' : 'jpg';
    const prefix = kind === 'person' ? 'person' : 'bg';
    const key = `${prefix}-${randomUUID()}.${ext}`;

    const filePath = resolve(root, key);
    const expiresAtMs = Date.now() + this.ttlMinutes() * 60_000;
    const photo: StoredTempPhoto = {
      key,
      kind,
      handLandmarks: kind === 'person' ? parseHandLandmarks(rawHandLandmarks) : undefined,
      userId,
      filePath,
      contentType: IMAGE_MEDIA_TYPES[format],
      expiresAtMs,
    };
    this.tempPhotos.set(key, photo);
    try {
      await writeFile(filePath, file.buffer, { mode: 0o600 });
    } catch (error) {
      await this.removePhoto(key, photo).catch(() => undefined);
      throw error;
    }

    return {
      key,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  /** Khởi tạo job bất đồng bộ và đưa vào hàng đợi xử lý. */
  async createJob(
    userId: bigint,
    dto: CreateTryOnJobDto,
  ): Promise<TryOnJobResponse> {
    this.assertEnabled();
    await this.pruneExpired();

    const person = this.tempPhotos.get(dto.personImageKey);
    if (
      !person ||
      person.kind !== 'person' ||
      person.userId !== userId ||
      person.expiresAtMs <= Date.now()
    ) {
      throw new NotFoundException(
        'Ảnh mẫu nhân vật không tồn tại hoặc đã hết hạn.',
      );
    }

    if (!this.allowsReferenceOptions() && (dto.backgroundImageKey || dto.prompt?.trim())) {
      throw new UnprocessableEntityException(
        'Mô hình FASHN chỉ hỗ trợ ảnh người và ảnh sản phẩm.',
      );
    }

    const background = dto.backgroundImageKey ? this.tempPhotos.get(dto.backgroundImageKey) : undefined;
    if (dto.backgroundImageKey && (!background || background.kind !== 'background' ||
      background.userId !== userId || background.expiresAtMs <= Date.now())) {
      throw new NotFoundException('Ảnh nền không tồn tại hoặc đã hết hạn.');
    }

    const colab = usesFashn();
    if (colab && !this.gateway.ready) {
      throw new ServiceUnavailableException({ code: 'AI_WORKER_OFFLINE', message: 'Colab worker chưa sẵn sàng.' });
    }
    const asset = colab ? this.gateway.assets.find((item) =>
      item.productId === dto.productId && item.variantId === dto.variantId &&
      (item.category === 'tops' ? dto.garmentType === 'upper_body' : dto.garmentType === 'lower_body')) : undefined;
    if (colab && !asset) {
      throw new UnprocessableEntityException('Biến thể chưa có ảnh flat-lay phù hợp với vùng thử.');
    }
    const garment = await this.lookupGarment(BigInt(dto.productId), BigInt(dto.variantId), asset);
    const now = Date.now();
    if (
      this.tempPhotos.get(dto.personImageKey) !== person ||
      person.expiresAtMs <= now ||
      (background && (this.tempPhotos.get(background.key) !== background || background.expiresAtMs <= now))
    ) {
      throw new NotFoundException('Ảnh mẫu đã bị xóa hoặc hết hạn.');
    }
    const pending = Array.from(this.jobs.values()).filter(
      (job) => job.status === 'queued' || job.status === 'processing',
    );
    const attempts = (this.recentAttempts.get(userId) ?? []).filter(
      (at) => now - at < 3_600_000,
    );
    if (attempts.length >= 8 || pending.some((job) => job.userId === userId)) {
      throw new HttpException(
        'Bạn đã đạt giới hạn lượt thử hoặc có lượt đang chạy.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (pending.length >= 4) {
      throw new ServiceUnavailableException(
        'Hàng đợi thử đồ đang đầy. Vui lòng thử lại.',
      );
    }
    this.recentAttempts.set(userId, [...attempts, now]);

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
      personImageKey: person.key,
      backgroundImageKey: background?.key,
      prompt: dto.prompt,
      abort: new AbortController(),
      status: 'queued',
      results: [],
      expiresAtMs: Date.now() + this.ttlMinutes() * 60_000,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.jobs.set(jobId, job);

    this.jobQueue = this.jobQueue.then(() =>
      job.abort.signal.aborted
        ? undefined
        : this.processJob(job, person, garment, colab, background),
    );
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
        redirect: 'error',
        headers: this.workerHeaders(),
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

  /** Lấy ảnh thật của sản phẩm đang bán. Từ chối nếu biến thể hoặc ảnh không tồn tại. */
  private async lookupGarment(
    productId: bigint,
    variantId: bigint,
    asset?: { imageId: string; categorySlug: string },
  ) {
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
            variants: { where: { status: 'ACTIVE' }, select: { color: true } },
            images: {
              ...(asset ? { where: { id: BigInt(asset.imageId) } } : {}),
              orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
              select: { storageKey: true, altText: true },
            },
          },
        },
      },
    });
    if (!variant)
      throw new NotFoundException('Biến thể sản phẩm không khả dụng.');
    const normalize = (value: string) =>
      value.normalize('NFC').trim().toLocaleLowerCase('vi');
    const color = normalize(variant.color);
    const colors = new Set(
      variant.product.variants.map((entry) => normalize(entry.color)),
    );
    // Dữ liệu cũ chưa gắn ảnh với SKU. Nhãn cuối sau dấu | xác định đúng màu.
    const image =
      variant.product.images.find((entry) => {
        const label = entry.altText?.split('|');
        return (
          label &&
          label.length > 1 &&
          normalize(label[label.length - 1]) === color
        );
      }) ?? (colors.size === 1 || asset ? variant.product.images[0] : undefined);
    if (!image)
      throw new UnprocessableEntityException(
        'Sản phẩm chưa có ảnh thử đồ cho màu này.',
      );
    try {
      const stored = await this.productStorage.read(image.storageKey);
      return { ...stored, name: variant.product.name, color: variant.color };
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
      throw new UnprocessableEntityException(
        'Không tìm thấy tệp ảnh sản phẩm để thử đồ.',
      );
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

  /** Gửi cặp ảnh tới worker, xác minh ảnh đầu ra rồi lưu riêng theo chủ sở hữu. */
  private async processJob(
    job: StoredTryOnJob,
    person: StoredTempPhoto,
    garment: { bytes: Buffer; contentType: string; name: string; color: string },
    colab: boolean,
    background?: StoredTempPhoto,
  ): Promise<void> {
    const onProcessing = () => {
      job.status = 'processing';
      job.updatedAt = new Date().toISOString();
    };
    if (!colab) onProcessing();
    const files: StoredResultVariant[] = [];
    try {
      const personBytes = await readFile(person.filePath);
      const remaining = Math.max(0, Math.min(job.expiresAtMs, person.expiresAtMs,
        background?.expiresAtMs ?? Infinity) - Date.now());
      const signal = AbortSignal.any([job.abort.signal, AbortSignal.timeout(Math.min(this.aiTimeoutMs(), remaining))]);
      const data = colab
        ? await this.gateway.generate({
            jobId: job.id,
            onProcessing,
            personImage: {
              bytes: personBytes,
              contentType: person.contentType,
              filename: basename(person.filePath),
              handLandmarks: person.handLandmarks,
            },
            garment: { name: garment.name, color: garment.color, image: garment },
            config: { garmentType: job.garmentType, aspectRatio: job.aspectRatio },
          }, signal).then((photos) => ({
            images_base64: photos.map(({ bytes }) => bytes.toString('base64')),
            mime_type: photos[0]?.contentType,
          }))
        : await this.inferWithWorker(job, person, personBytes, garment, signal, background);
      const format =
        data.mime_type === 'image/jpeg'
          ? 'jpg'
          : data.mime_type === 'image/png'
            ? 'png'
            : undefined;
      const images = data.images_base64;
      if (
        !format ||
        !Array.isArray(images) ||
        !images.length ||
        images.length > 2
      ) {
        throw new Error('Dịch vụ AI không trả về ảnh kết quả hợp lệ.');
      }
      for (const [index, encoded] of images.entries()) {
        if (typeof encoded !== 'string' || encoded.length > 7_000_000) {
          throw new Error('Dữ liệu ảnh AI không hợp lệ hoặc quá lớn.');
        }
        const bytes = Buffer.from(encoded, 'base64');
        try {
          validateImageContent(bytes, format);
        } catch {
          throw new Error('Dịch vụ AI trả về ảnh không đọc được.');
        }
        signal.throwIfAborted();
        const filePath = resolve(
          this.storageRoot(),
          `result-${index}-${job.id}.${format}`,
        );
        files.push({ filePath, contentType: IMAGE_MEDIA_TYPES[format] });
        await writeFile(filePath, bytes, { mode: 0o600 });
      }
      signal.throwIfAborted();
      job.results = files;
      job.status = 'completed';
    } catch (error) {
      await Promise.allSettled(
        files.map((file) => rm(file.filePath, { force: true })),
      );
      if (job.abort.signal.aborted) return;
      job.status = 'failed';
      if (error instanceof Error && error.name === 'TimeoutError') {
        job.errorMessage =
          'AI mất quá nhiều thời gian. Bạn có thể thử lại với ảnh đã chọn.';
      } else {
        job.errorMessage =
          error instanceof Error &&
          (error.message.startsWith('Dịch vụ AI') ||
            error.message.startsWith('Dữ liệu ảnh') ||
            error.message.startsWith('Ảnh thử đồ:'))
            ? error.message
            : 'Dịch vụ AI hiện không thể thử đồ. Vui lòng thử lại sau.';
      }
    } finally {
      job.updatedAt = new Date().toISOString();
    }
  }

  /** Gọi FastAPI bằng ảnh đã xác thực, kèm tùy chọn Studio nếu dùng CatVTON. */
  private async inferWithWorker(
    job: StoredTryOnJob,
    person: StoredTempPhoto,
    personBytes: Buffer,
    garment: { bytes: Buffer; contentType: string; name: string; color: string },
    signal: AbortSignal,
    background?: StoredTempPhoto,
  ) {
    const form = new FormData();
    form.append(
      'person_image',
      new Blob([new Uint8Array(personBytes)], { type: person.contentType }),
      basename(person.filePath),
    );
    form.append(
      'garment_image',
      new Blob([new Uint8Array(garment.bytes)], {
        type: garment.contentType,
      }),
      garment.contentType === 'image/png' ? 'garment.png' : 'garment.jpg',
    );
    form.append('garment_type', job.garmentType);
    form.append('aspect_ratio', job.aspectRatio);
    if (this.allowsReferenceOptions()) {
      form.append('garment_name', garment.name);
      form.append('garment_color', garment.color);
      if (job.prompt) form.append('prompt', job.prompt);
      if (background) {
        const bytes = await readFile(background.filePath);
        form.append('background_image', new Blob([new Uint8Array(bytes)], { type: background.contentType }), basename(background.filePath));
      }
    }

    const response = await fetch(`${this.aiBaseUrl()}/tryon/infer`, {
      method: 'POST',
      redirect: 'error',
      headers: this.workerHeaders(),
      body: form,
      signal,
    });
    if (!response.ok) {
      if ([413, 422, 429].includes(response.status)) {
        const detail = await this.readSafeWorkerDetail(response);
        throw new Error(
          detail
            ? `Ảnh thử đồ: ${detail}`
            : 'Dữ liệu ảnh hoặc năng lực xử lý không đáp ứng yêu cầu.',
        );
      }
      throw new Error(`AI worker HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || '';
    return contentType.includes('application/json')
      ? ((await response.json()) as {
          images_base64?: unknown;
          mime_type?: unknown;
        })
      : {
          images_base64: [
            Buffer.from(await response.arrayBuffer()).toString('base64'),
          ],
          mime_type: contentType,
        };
  }
}
