import React from 'react';
import { Linking } from 'react-native';
import { useApp } from '../state/AppContext';
import type { DeliveryPoint } from '../types/api';
import { EditorialButton } from './UiPrimitives';

/** Mở điểm nhận đã lưu theo đơn, kể cả khi khách sửa sổ địa chỉ sau đó. */
export function DeliveryPointButton({ point }: { point?: DeliveryPoint }) {
  const { showToast } = useApp();
  if (!point) return null;
  const query = encodeURIComponent(`${point.latitude},${point.longitude}`);
  return (
    <EditorialButton label="Xem điểm giao trên bản đồ" variant="ghost" compact
      onPress={() => {
        void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${query}`)
          .catch(() => showToast('error', 'Chưa mở được bản đồ.'));
      }}
    />
  );
}
