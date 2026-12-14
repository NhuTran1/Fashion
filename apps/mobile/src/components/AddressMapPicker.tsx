import React from 'react';

export interface SelectedMapPoint {
  lat: number;
  lng: number;
}

export interface AddressMapPickerProps {
  selectedPoint: SelectedMapPoint | null;
  onSelectPoint: (point: SelectedMapPoint) => void;
}

/** Stub cho nền tảng native (Android/iOS): bản đồ tương tác chỉ kích hoạt trên Expo Web. */
export function AddressMapPicker(_props: AddressMapPickerProps): React.ReactElement | null {
  return null;
}
