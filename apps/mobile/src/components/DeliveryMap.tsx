import React from 'react';
import { Text } from 'react-native';
import type { DeliveryPoint, StoreLocation } from '../types/api';

export interface DeliveryMapProps {
  origin: StoreLocation;
  value?: DeliveryPoint;
  onSelect: (point: DeliveryPoint) => void;
}

export function DeliveryMap(_props: DeliveryMapProps) {
  return <Text>Mở bản Web để sử dụng bản đồ chọn điểm giao.</Text>;
}
