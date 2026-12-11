import React, { useEffect, useRef, useState } from 'react';
import { Map, Marker, NavigationControl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { DeliveryMapProps } from './DeliveryMap';

export function DeliveryMap({ origin, value, onSelect }: DeliveryMapProps) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<Map | null>(null);
  const pin = useRef<Marker | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let instance: Map;
    try {
      instance = new Map({
        container,
        style: process.env.EXPO_PUBLIC_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty',
        center: [origin.longitude, origin.latitude],
        zoom: 13,
        maxZoom: 19,
        scrollZoom: false,
        dragRotate: false,
        touchPitch: false,
        cooperativeGestures: true,
      });
    } catch {
      setStatus('unavailable');
      return;
    }
    map.current = instance;
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-left');
    const sender = new Marker({ color: '#263b85' })
      .setLngLat([origin.longitude, origin.latitude])
      .addTo(instance);
    sender.getElement().title = origin.label;
    instance.on('click', ({ lngLat }) => select.current({
      latitude: lngLat.lat,
      longitude: lngLat.wrap().lng,
    }));
    const timeout = window.setTimeout(() => setStatus('unavailable'), 10000);
    instance.once('load', () => {
      window.clearTimeout(timeout);
      setStatus('ready');
    });
    return () => {
      window.clearTimeout(timeout);
      sender.remove();
      pin.current?.remove();
      pin.current = null;
      instance.remove();
      map.current = null;
    };
  }, [origin.latitude, origin.longitude, origin.label]);

  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    pin.current?.remove();
    if (!value) return;
    const location: [number, number] = [value.longitude, value.latitude];
    pin.current = new Marker({ color: '#b23432' }).setLngLat(location).addTo(instance);
    pin.current.getElement().title = 'Điểm giao đã chọn';
    if (!instance.getBounds().contains(location)) instance.jumpTo({ center: location, zoom: 15 });
  }, [origin.latitude, origin.longitude, origin.label, value]);

  return (
    <div>
      <div ref={host} aria-label="Bản đồ chọn điểm giao" data-map-status={status}
        style={{ height: 310, width: '100%', borderRadius: 12, overflow: 'hidden', display: status === 'unavailable' ? 'none' : undefined }} />
      {status === 'loading' ? <div role="status">Đang tải bản đồ…</div> : null}
      {status === 'unavailable' ? (
        <div role="status">Chưa tải được bản đồ. Bạn có thể dùng vị trí hiện tại hoặc lưu địa chỉ bằng chữ.</div>
      ) : null}
    </div>
  );
}
