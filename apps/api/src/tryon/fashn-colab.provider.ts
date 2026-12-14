import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { MAX_PRODUCT_IMAGE_BYTES, validateImageContent } from '../catalog/product-image-policy';
import type { TryOnImage, TryOnProvider, TryOnProviderInput } from './tryon-provider';

const heartbeatMs = 35_000;
const memoryLimit = 4;
type Asset = { productId: string; variantId: string; imageId: string; categorySlug: string; category: 'tops' | 'bottoms' };
type Job = {
  id: string; input: TryOnProviderInput; lease?: string;
  finish: (error?: Error, image?: TryOnImage) => void;
};
class GatewayError extends Error {
  constructor(readonly status: number) { super(`Gateway HTTP ${status}`); }
}

/** Chỉ bật gateway khi cấu hình dev yêu cầu FASHN rõ ràng. */
export function usesFashn() {
  const configured = process.env.TRYON_PROVIDER?.trim();
  if (process.env.TRYON_ENABLED === 'true' && configured && !['fashn-colab-dev', 'catvton'].includes(configured)) {
    throw new Error('TRYON_PROVIDER không hợp lệ.');
  }
  const enabled = configured === 'fashn-colab-dev' && process.env.TRYON_ENABLED === 'true';
  if (enabled && process.env.NODE_ENV === 'production') throw new Error('FASHN Colab chỉ hỗ trợ môi trường dev.');
  return enabled;
}

/** Đọc danh sách ảnh flat-lay đã xác nhận và kiểm tra ánh xạ trước khi mở gateway. */
function readAssets(): Asset[] {
  const path = process.env.TRYON_FASHN_ASSETS;
  if (!path) return [];
  const data: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(data)) throw new Error('TRYON_FASHN_ASSETS phải là một mảng JSON.');
  const ids = new Set<string>();
  const assets = data.map((item: Partial<Asset> | null) => {
    if (!item || typeof item.productId !== 'string' || !/^\d+$/.test(item.productId) ||
        typeof item.variantId !== 'string' || !/^\d+$/.test(item.variantId) || ids.has(item.variantId) ||
        typeof item.imageId !== 'string' || !/^\d+$/.test(item.imageId) ||
        typeof item.categorySlug !== 'string' || !item.categorySlug ||
        (item.category !== 'tops' && item.category !== 'bottoms')) throw new Error('Cấu hình ảnh FASHN không hợp lệ.');
    ids.add(item.variantId);
    return { productId: item.productId, variantId: item.variantId, imageId: item.imageId,
      categorySlug: item.categorySlug, category: item.category };
  });
  return process.env.TRYON_FASHN_TOPS_ONLY === 'true'
    ? assets.filter((asset) => asset.category === 'tops')
    : assets;
}

/** Gateway pull cục bộ, chỉ worker được cấp quyền mới có thể đọc ảnh của lease hiện hành. */
@Injectable()
export class FashnColabProvider implements TryOnProvider, OnModuleInit, OnModuleDestroy {
  /** Đọc ảnh đã duyệt theo cấu hình dev hiện tại để Web nhận được thay đổi khi polling. */
  get assets() { return usesFashn() ? readAssets() : []; }
  private readonly jobs = new Map<string, Job>();
  private active?: Job;
  private worker?: string;
  private lastSeen = 0;
  private tokenHash?: Buffer;
  private readonly completed = new Map<string, { worker: string; lease: string; action: string; until: number }>();
  private timer?: NodeJS.Timeout;
  private readonly server = createServer((req, res) => {
    void this.handle(req, res).catch((error: unknown) => {
      if (!res.headersSent && !res.destroyed) this.send(res, error instanceof GatewayError ? error.status : 500);
      else res.destroy();
    });
  });

  /** Mở cổng gateway riêng, không đăng ký route trên NestJS. */
  async onModuleInit() {
    if (!usesFashn() || this.tokenHash) return;
    readAssets();
    const token = process.env.TRYON_WORKER_TOKEN;
    const port = Number(process.env.TRYON_GATEWAY_PORT ?? 3105);
    if (!token || !/^[A-Za-z0-9_-]{43,128}$/.test(token) || !Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error('Cần TRYON_WORKER_TOKEN mạnh và TRYON_GATEWAY_PORT hợp lệ.');
    }
    this.tokenHash = this.hash(token);
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, '127.0.0.1', () => {
        this.server.off('error', reject);
        resolve();
      });
    });
    this.timer = setInterval(() => this.sweep(), 1000).unref();
  }

  /** Kết thúc các job còn chờ và đóng listener riêng khi API dừng. */
  onModuleDestroy() {
    clearInterval(this.timer);
    for (const job of this.jobs.values()) job.finish(new Error('AI Worker Offline.'));
    if (this.server.listening) this.server.close();
  }

  /** Báo sẵn sàng theo heartbeat độc lập với inference CUDA. */
  get ready() { return Date.now() - this.lastSeen < heartbeatMs; }

  /** Đưa một job vào hàng đợi có giới hạn và chờ kết quả hoặc AbortSignal. */
  generate(input: TryOnProviderInput, signal: AbortSignal): Promise<readonly TryOnImage[]> {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (!this.ready) return Promise.reject(new Error('AI Worker Offline.'));
    const { jobId, garment } = input;
    if (!jobId || !garment.image || this.jobs.has(jobId) || this.jobs.size >= memoryLimit) {
      return Promise.reject(new Error('AI worker đang bận hoặc thiếu ảnh flat-lay đã xác nhận.'));
    }
    return new Promise((resolve, reject) => {
      const abort = () => job.finish(signal.reason instanceof Error ? signal.reason : new Error('Try-On timeout.'));
      const job: Job = { id: jobId, input, finish: (error, image) => {
        this.jobs.delete(jobId);
        if (this.active === job) this.active = undefined;
        signal.removeEventListener('abort', abort);
        if (image) resolve([image]); else reject(error);
      } };
      this.jobs.set(jobId, job);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  /** Dọn dấu callback và hủy tất cả job khi worker quá hạn heartbeat. */
  private sweep() {
    for (const [id, item] of this.completed) if (item.until <= Date.now()) this.completed.delete(id);
    if (this.ready) return;
    this.worker = undefined;
    this.active = undefined;
    for (const job of this.jobs.values()) job.finish(new Error('AI Worker Offline. Mất heartbeat từ Colab.'));
  }

  /** Kiểm tra token với độ dài cố định. */
  private hash(value: string) { return createHash('sha256').update(value).digest(); }

  /** Trả JSON hoặc ảnh mà không cho phép cache. */
  private send(res: ServerResponse, status: number, data?: object | Buffer, mime = 'application/json') {
    res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff' });
    res.end(Buffer.isBuffer(data) ? data : data ? JSON.stringify(data) : undefined);
  }

  /** Đọc kết quả nhị phân trong giới hạn kích thước trước khi giải mã PNG. */
  private async readOutput(req: IncomingMessage) {
    const length = Number(req.headers['content-length']);
    if (req.headers['content-type'] !== 'image/png') throw new GatewayError(415);
    if (!Number.isInteger(length) || length <= 0 || length > MAX_PRODUCT_IMAGE_BYTES) throw new GatewayError(413);
    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk as Uint8Array);
      received += bytes.length;
      if (received > length) throw new GatewayError(413);
      chunks.push(bytes);
    }
    const output = Buffer.concat(chunks);
    try { validateImageContent(output, 'png'); } catch { throw new GatewayError(422); }
    return output;
  }

  /** Chỉ xử lý các phương thức và đường dẫn đã xác định trong giao thức worker. */
  private async handle(req: IncomingMessage, res: ServerResponse) {
    const auth = req.headers.authorization ?? '';
    if (!this.tokenHash || !auth.startsWith('Bearer ') || !timingSafeEqual(this.hash(auth.slice(7)), this.tokenHash)) {
      this.send(res, 401); return;
    }
    this.sweep();
    const url = req.url ?? '';
    if (url === '/worker/v1/health' && req.method === 'GET') { this.send(res, 200, { ready: this.ready }); return; }
    const heartbeat = url === '/worker/v1/heartbeat' && req.method === 'POST';
    const claim = url === '/worker/v1/claim' && req.method === 'POST';
    const route = /^\/worker\/v1\/jobs\/([a-f0-9-]{36})\/(person|garment|complete|fail)$/.exec(url);
    if (!heartbeat && !claim && !route) throw new GatewayError(404);
    const worker = req.headers['x-worker-id'];
    if (typeof worker !== 'string' || !/^[a-f0-9-]{36}$/.test(worker)) throw new GatewayError(400);
    if (heartbeat) {
      if (this.worker && this.worker !== worker) throw new GatewayError(409);
      this.worker = worker;
      this.lastSeen = Date.now();
      this.send(res, 204); return;
    }
    if (this.worker !== worker) throw new GatewayError(409);
    if (claim) {
      const job = this.active ?? this.jobs.values().next().value;
      if (!job || !this.jobs.has(job.id)) { this.send(res, 204); return; }
      if (!job.lease) {
        this.active = job;
        job.lease = randomUUID();
        job.input.onProcessing?.();
      }
      this.send(res, 200, { jobId: job.id, lease: job.lease,
        ...(job.input.personImage.handLandmarks ? { handLandmarks: job.input.personImage.handLandmarks } : {}),
        category: job.input.config.garmentType === 'lower_body' ? 'bottoms' : 'tops', photoType: 'flat-lay' });
      return;
    }
    if (!route) throw new GatewayError(404);
    const [, id, action] = route;
    const lease = req.headers['x-job-lease'];
    const final = action === 'complete' || action === 'fail';
    const previous = this.completed.get(id);
    if (req.method === 'POST' && final && previous && previous.worker === worker && previous.lease === lease) {
      this.send(res, previous.action === action ? 204 : 409); return;
    }
    const job = this.active;
    if (!job || job.id !== id || !lease || job.lease !== lease) throw new GatewayError(404);
    if (req.method === 'GET' && !final && this.jobs.has(id)) {
      const photo = action === 'person' ? job.input.personImage : job.input.garment.image;
      if (!photo || photo.bytes.length > MAX_PRODUCT_IMAGE_BYTES) throw new GatewayError(422);
      this.send(res, 200, photo.bytes, photo.contentType); return;
    }
    if (req.method !== 'POST' || !final) throw new GatewayError(404);
    if (!this.jobs.has(id)) { this.active = undefined; throw new GatewayError(410); }
    const bytes = action === 'complete' ? await this.readOutput(req) : undefined;
    const receipt = this.completed.get(id);
    if (receipt && receipt.worker === worker && receipt.lease === lease) {
      this.send(res, receipt.action === action ? 204 : 409); return;
    }
    if (this.active !== job || !this.jobs.has(id) || !this.ready) throw new GatewayError(409);
    this.completed.set(id, { worker, lease: job.lease, action, until: Date.now() + 120_000 });
    this.active = undefined;
    if (bytes) {
      const seconds = Number(req.headers['x-inference-seconds']);
      const peakBytes = Number(req.headers['x-peak-allocated-bytes']);
      const pipelineId = req.headers['x-pipeline-id'];
      if (Number.isFinite(seconds) && seconds > 0 && Number.isSafeInteger(peakBytes) && peakBytes > 0 &&
          typeof pipelineId === 'string' && /^[a-f0-9-]{36}$/.test(pipelineId)) {
        console.info('FASHN job', { id, pipelineId, seconds, peakBytes });
      }
      job.finish(undefined, { bytes, contentType: 'image/png' });
    }
    else job.finish(new Error('Worker FASHN không xử lý được ảnh. Kiểm tra log Colab.'));
    this.send(res, 204);
  }
}
