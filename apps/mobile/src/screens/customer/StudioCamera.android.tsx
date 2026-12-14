import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions, type CameraType } from 'expo-camera';
import { EditorialButton } from '../../components/UiPrimitives';
import { TryOnCameraControls, TryOnCountdownOverlay } from './TryOnCameraControls';
import type { StudioCameraProps } from './StudioCamera';
import { useCaptureCountdown } from './useCaptureCountdown';

/** Điều khiển camera Android và trả JPEG tạm thời cho bước xem lại. */
export function StudioCamera({ height, onPhoto, onClose, onError }: StudioCameraProps) {
  const [permission, requestPermission, refreshPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<CameraType>('front');
  const [ready, setReady] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const camera = useRef<CameraView | null>(null);
  const session = useRef(0);
  const mounted = useRef(true);
  const checkReady = () => AppState.currentState === 'active' && !!camera.current;
  const countdown = useCaptureCountdown(ready && !!permission?.granted, takePhoto, checkReady);
  const { cancel } = countdown;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      session.current += 1;
    };
  }, []);

  useEffect(() => {
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshPermission().catch(() => undefined);
      } else if (permission?.granted) {
        cancel();
        session.current += 1;
        onClose();
      }
    });
    const blur = AppState.addEventListener('blur', cancel);
    return () => {
      appState.remove();
      blur.remove();
    };
  }, [cancel, onClose, permission?.granted, refreshPermission]);

  /** Chờ quyền camera trước khi dựng preview. */
  async function allowCamera() {
    setRequesting(true);
    try {
      if (permission?.canAskAgain === false) {
        await Linking.openSettings();
        return;
      }
      const grant = await requestPermission();
      if (mounted.current && !grant.granted)
        onError('Hãy cấp quyền camera trong Cài đặt hoặc chọn ảnh từ thư viện.');
    } catch {
      if (mounted.current) onError('Không thể yêu cầu quyền camera.');
    } finally {
      if (mounted.current) setRequesting(false);
    }
  }

  /** Chụp ảnh từ phiên camera hiện hành và bỏ qua ảnh nếu phiên đã đóng. */
  async function takePhoto() {
    const currentSession = session.current;
    try {
      const photo = await camera.current?.takePictureAsync({ quality: 0.92 });
      if (!photo || !mounted.current || currentSession !== session.current || !checkReady()) return;
      onPhoto({
        previewUri: photo.uri,
        uploadFile: { uri: photo.uri, fileName: 'camera-capture.jpg', mimeType: 'image/jpeg' },
      });
    } catch {
      if (mounted.current && currentSession === session.current)
        onError('Không thể chụp ảnh. Hãy mở lại camera và thử lại.');
    }
  }

  if (!permission?.granted) {
    return (
      <EditorialButton
        label={permission?.canAskAgain === false ? 'Mở cài đặt quyền camera' : 'Cấp quyền camera'}
        disabled={!permission}
        loading={requesting}
        onPress={() => void allowCamera()}
      />
    );
  }

  return (
    <View style={styles.camera}>
      <View style={[styles.preview, { height }]}>
        <CameraView
          key={facing}
          ref={camera}
          style={StyleSheet.absoluteFill}
          facing={facing}
          ratio="4:3"
          mirror={facing === 'front'}
          onCameraReady={() => setReady(true)}
          onMountError={() => {
            cancel();
            setReady(false);
            onError('Không thể mở camera. Hãy kiểm tra quyền hoặc chọn ảnh từ thư viện.');
          }}
        />
        <TryOnCountdownOverlay remaining={countdown.remaining} />
      </View>
      <TryOnCameraControls countdown={countdown} ready={ready} />
      <EditorialButton
        label="Đổi camera"
        variant="secondary"
        disabled={countdown.capturing}
        onPress={() => {
          cancel();
          session.current += 1;
          setReady(false);
          setFacing((value) => (value === 'front' ? 'back' : 'front'));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  camera: { width: '100%', gap: 8 },
  preview: { overflow: 'hidden', borderRadius: 8, backgroundColor: '#121815' },
});
