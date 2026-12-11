import type { TryOnConfig } from '../types/api';

/** Diễn giải trạng thái máy chủ thử đồ trên trang sản phẩm và phòng thử. */
export function tryOnStatusMessage(config: TryOnConfig | null) {
  switch (config?.readiness) {
    case 'ready': return 'Tải ảnh hoặc mở camera để xem thử trang phục này.';
    case 'feature_disabled': return 'Cửa hàng đang tắt tính năng thử đồ.';
    case 'worker_unreachable': return 'Hiện chưa kết nối được với máy chủ thử đồ.';
    case 'model_not_ready': return 'Máy chủ thử đồ đã kết nối và đang chờ mô hình sẵn sàng.';
    default: return config?.enabled
      ? 'Tải ảnh hoặc mở camera để xem thử trang phục này.'
      : 'Chưa xác nhận được trạng thái của phòng thử đồ.';
  }
}
