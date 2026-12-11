import type { DeliveryPoint } from '../types/api';

/** Tính khoảng cách địa lý giữa điểm gửi và điểm ghim. */
export function deliveryDistanceKm(from: DeliveryPoint, to: DeliveryPoint) {
  const rad = Math.PI / 180;
  const a = Math.sin((to.latitude - from.latitude) * rad / 2) ** 2 +
    Math.cos(from.latitude * rad) * Math.cos(to.latitude * rad) *
    Math.sin((to.longitude - from.longitude) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function formatDistance(km: number) {
  return km.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' km';
}
