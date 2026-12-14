import React, { useEffect, useRef, useState } from 'react';
import type { AddressMapPickerProps, SelectedMapPoint } from './AddressMapPicker';

interface LeafletMapLike {
  setView: (center: [number, number], zoom: number) => LeafletMapLike;
  on: (event: string, handler: (e: { latlng: { lat: number; lng: number } }) => void) => void;
  remove: () => void;
}

interface LeafletMarkerLike {
  setLatLng: (coords: [number, number]) => void;
  addTo: (map: LeafletMapLike) => LeafletMarkerLike;
  on: (event: string, handler: () => void) => void;
  getLatLng: () => { lat: number; lng: number };
}

interface LeafletGlobal {
  map: (el: HTMLElement, opts?: Record<string, unknown>) => LeafletMapLike;
  tileLayer: (url: string, opts?: Record<string, unknown>) => { addTo: (map: LeafletMapLike) => void };
  marker: (coords: [number, number], opts?: Record<string, unknown>) => LeafletMarkerLike;
}

const LEAFLET_CSS_ID = 'soi-leaflet-css';
const LEAFLET_JS_ID = 'soi-leaflet-js';
const LEAFLET_CSS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const DEFAULT_CENTER: [number, number] = [10.7769, 106.7009];

function getLeafletGlobal(): LeafletGlobal | undefined {
  return (window as unknown as { L?: LeafletGlobal }).L;
}

function loadLeaflet(): Promise<LeafletGlobal> {
  const existing = getLeafletGlobal();
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    if (!document.getElementById(LEAFLET_CSS_ID)) {
      const link = document.createElement('link');
      link.id = LEAFLET_CSS_ID;
      link.rel = 'stylesheet';
      link.href = LEAFLET_CSS_URL;
      document.head.appendChild(link);
    }

    const existingScript = document.getElementById(LEAFLET_JS_ID) as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener('load', () => {
        const loaded = getLeafletGlobal();
        if (loaded) resolve(loaded);
        else reject(new Error('Không thể khởi tạo Leaflet.'));
      });
      existingScript.addEventListener('error', () => reject(new Error('Không tải được thư viện bản đồ.')));
      return;
    }

    const script = document.createElement('script');
    script.id = LEAFLET_JS_ID;
    script.src = LEAFLET_JS_URL;
    script.async = true;
    script.onload = () => {
      const loaded = getLeafletGlobal();
      if (loaded) resolve(loaded);
      else reject(new Error('Không thể khởi tạo Leaflet.'));
    };
    script.onerror = () => reject(new Error('Không tải được thư viện bản đồ.'));
    document.body.appendChild(script);
  });
}

/**
 * Bản đồ tương tác Leaflet chỉ dành cho Expo Web:
 * - Click hoặc kéo ghim để chọn tọa độ tham khảo khi giao hàng.
 * - Tùy chọn lấy vị trí trình duyệt khi người dùng chủ động nhấn nút.
 * - Fallback an toàn nếu offline hoặc chưa cấu hình geocoding provider.
 */
export function AddressMapPicker({
  selectedPoint,
  onSelectPoint,
}: AddressMapPickerProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMapLike | null>(null);
  const markerRef = useRef<LeafletMarkerLike | null>(null);
  const leafletRef = useRef<LeafletGlobal | null>(null);

  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [geoMessage, setGeoMessage] = useState<string>('');
  const [locating, setLocating] = useState(false);

  const geocodingConfigured = Boolean(process.env.EXPO_PUBLIC_GEOCODING_URL);

  useEffect(() => {
    let active = true;
    const target = containerRef.current;
    if (!target) return;

    void loadLeaflet()
      .then((L) => {
        if (!active || !containerRef.current) return;
        leafletRef.current = L;
        const initialCoords: [number, number] = selectedPoint
          ? [selectedPoint.lat, selectedPoint.lng]
          : DEFAULT_CENTER;
        const map = L.map(containerRef.current).setView(initialCoords, selectedPoint ? 15 : 12);
        const tileUrl =
          process.env.EXPO_PUBLIC_MAP_TILE_URL ||
          'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
        L.tileLayer(tileUrl, {
          attribution: '&copy; OpenStreetMap',
          maxZoom: 19,
        }).addTo(map);

        const placeOrMoveMarker = (pt: SelectedMapPoint) => {
          if (markerRef.current) {
            markerRef.current.setLatLng([pt.lat, pt.lng]);
          } else {
            const marker = L.marker([pt.lat, pt.lng], { draggable: true }).addTo(map);
            marker.on('dragend', () => {
              const pos = marker.getLatLng();
              onSelectPoint({
                lat: Number(pos.lat.toFixed(6)),
                lng: Number(pos.lng.toFixed(6)),
              });
            });
            markerRef.current = marker;
          }
        };

        if (selectedPoint) {
          placeOrMoveMarker(selectedPoint);
        }

        map.on('click', (e) => {
          const nextPt = {
            lat: Number(e.latlng.lat.toFixed(6)),
            lng: Number(e.latlng.lng.toFixed(6)),
          };
          placeOrMoveMarker(nextPt);
          onSelectPoint(nextPt);
        });

        mapRef.current = map;
        setMapStatus('ready');
      })
      .catch(() => {
        if (active) setMapStatus('error');
      });

    return () => {
      active = false;
      markerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!selectedPoint || !mapRef.current || !leafletRef.current) return;
    const L = leafletRef.current;
    if (markerRef.current) {
      markerRef.current.setLatLng([selectedPoint.lat, selectedPoint.lng]);
    } else {
      const marker = L.marker([selectedPoint.lat, selectedPoint.lng], { draggable: true }).addTo(
        mapRef.current,
      );
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onSelectPoint({
          lat: Number(pos.lat.toFixed(6)),
          lng: Number(pos.lng.toFixed(6)),
        });
      });
      markerRef.current = marker;
    }
    mapRef.current.setView([selectedPoint.lat, selectedPoint.lng], 15);
  }, [selectedPoint, onSelectPoint]);

  const handleUseBrowserLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoMessage('Trình duyệt không hỗ trợ định vị.');
      return;
    }
    setLocating(true);
    setGeoMessage('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const nextPt = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        onSelectPoint(nextPt);
      },
      () => {
        setLocating(false);
        setGeoMessage('Không lấy được vị trí trình duyệt. Bạn có thể click trực tiếp trên bản đồ.');
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  };

  return (
    <div
      style={{
        border: '1px solid #E3EAE6',
        borderRadius: 12,
        padding: 12,
        backgroundColor: '#F9FBFA',
        marginBottom: 14,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 700, color: '#1E242B' }}>
          Bản đồ chọn ghim vị trí (tùy chọn)
        </span>
        <button
          type="button"
          onClick={handleUseBrowserLocation}
          disabled={locating || mapStatus !== 'ready'}
          style={{
            border: '1px solid #C9D6CF',
            borderRadius: 999,
            backgroundColor: '#FFFFFF',
            color: '#1E242B',
            padding: '5px 12px',
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {locating ? 'Đang lấy vị trí...' : 'Vị trí hiện tại'}
        </button>
      </div>

      {mapStatus === 'error' ? (
        <div
          style={{
            padding: 14,
            borderRadius: 10,
            backgroundColor: '#EEF3F0',
            color: '#64706A',
            fontSize: 12,
          }}
        >
          Không tải được bản đồ tương tác. Bạn vẫn có thể nhập và lưu địa chỉ chi tiết bình thường.
        </div>
      ) : (
        <div
          ref={containerRef}
          aria-label="Bản đồ chọn vị trí giao hàng"
          style={{
            width: '100%',
            height: 220,
            borderRadius: 10,
            overflow: 'hidden',
            backgroundColor: '#EEF3F0',
          }}
        />
      )}

      <div style={{ marginTop: 8, fontSize: 12, color: '#64706A', lineHeight: '18px' }}>
        {selectedPoint ? (
          <span>
            Ghim đã chọn: <strong>{selectedPoint.lat}, {selectedPoint.lng}</strong> — Vui lòng xác
            nhận lại địa chỉ chi tiết ở ô bên dưới.
          </span>
        ) : (
          <span>Click hoặc kéo ghim trên bản đồ để đánh dấu vị trí giao hàng.</span>
        )}
        {!geocodingConfigured ? (
          <div style={{ marginTop: 2 }}>
            Tìm kiếm địa chỉ tự động trên bản đồ chưa bật (chưa cấu hình{' '}
            <code>EXPO_PUBLIC_GEOCODING_URL</code>).
          </div>
        ) : null}
        {geoMessage ? <div style={{ color: '#B4690E', marginTop: 4 }}>{geoMessage}</div> : null}
      </div>
    </div>
  );
}
