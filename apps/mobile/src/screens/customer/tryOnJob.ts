import { fashionApi } from '../../api/client';
import type { TryOnJob } from '../../types/api';

export const tryOnJobLabels = {
  queued: 'Đang xếp hàng',
  processing: 'Đang xử lý',
  completed: 'Đã hoàn thành',
  failed: 'Thử đồ thất bại',
};

/** Giới hạn thời gian từng request và hủy request khi phiên theo dõi kết thúc. */
export async function tryOnRequest<T>(
  parent: AbortSignal,
  milliseconds: number,
  message: string,
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) throw new Error('Phiên thử đồ đã đóng.');
  parent.addEventListener('abort', abort);
  const timeout = setTimeout(abort, milliseconds);
  try {
    return await request(controller.signal);
  } catch (error) {
    if (controller.signal.aborted && !parent.aborted) throw new Error(message, { cause: error });
    throw error;
  } finally {
    clearTimeout(timeout);
    parent.removeEventListener('abort', abort);
  }
}

/** Theo dõi cùng một job theo nhịp Web, chỉ gửi GET sau khi request trước đã xong. */
export async function pollTryOnJob(
  initial: TryOnJob,
  signal: AbortSignal,
  onUpdate: (job: TryOnJob) => void,
) {
  const deadline = performance.now() + 270_000;
  let job = initial;
  while (!signal.aborted) {
    onUpdate(job);
    if (job.status === 'completed' || job.status === 'failed') return job;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, 1200);
      signal.addEventListener('abort', finish);
    });
    if (signal.aborted) return;
    const remaining = deadline - performance.now();
    const message = 'Đã hết thời gian chờ. Hãy kiểm tra lại trạng thái của job.';
    if (remaining <= 0) throw new Error(message);
    job = await tryOnRequest(signal, Math.min(remaining, 20_000), message, (requestSignal) =>
      fashionApi.getTryOnJob(job.id, requestSignal),
    );
  }
}
