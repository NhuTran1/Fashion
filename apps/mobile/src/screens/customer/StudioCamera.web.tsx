import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { EditorialButton } from '../../components/UiPrimitives';
import { captureTryOnFrame, isTryOnFrameReady } from './liveTryOnCaptureFrame.web';
import type { StudioCameraProps } from './StudioCamera';
import { TryOnCameraControls, TryOnCountdownOverlay } from './TryOnCameraControls';
import { useCaptureCountdown } from './useCaptureCountdown';

/** Xem trước video nguồn và tạo JPEG cho bước xem lại trên Web. */
export function StudioCamera({ height, onPhoto, onClose, onError }: StudioCameraProps) {
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [ready, setReady] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const countdown = useCaptureCountdown(ready, takePhoto, () => isTryOnFrameReady(video.current));
  const { cancel } = countdown;

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let active = true;
    let stream: MediaStream | undefined;

    /** Dừng thao tác chụp nếu trình duyệt ngắt camera hoặc ẩn tab. */
    function unavailable() {
      cancel();
      setReady(false);
    }
    function checkVideo() {
      setReady(isTryOnFrameReady(element));
    }
    function onVisibility() {
      if (document.hidden) unavailable();
      else checkVideo();
    }
    function ended() {
      unavailable();
      onError('Camera đã ngắt hoặc quyền truy cập đã bị thu hồi.');
      onClose();
    }

    /** Chỉ gắn stream khi màn hình vẫn đang dùng camera này. */
    async function openCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 768 }, height: { ideal: 1024 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        stream.getVideoTracks().forEach((track) => {
          track.addEventListener('ended', ended);
          track.addEventListener('mute', unavailable);
          track.addEventListener('unmute', checkVideo);
        });
        if (element) {
          element.srcObject = stream;
          await element.play();
        }
      } catch {
        if (active) {
          onError('Không mở được webcam. Hãy kiểm tra quyền hoặc chọn ảnh.');
          onClose();
        }
      }
    }
    void openCamera();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      for (const track of stream?.getTracks() ?? []) {
        track.removeEventListener('ended', ended);
        track.removeEventListener('mute', unavailable);
        track.removeEventListener('unmute', checkVideo);
        track.stop();
      }
      element.srcObject = null;
    };
  }, [cancel, facing, onClose, onError]);

  /** Chụp trực tiếp từ video, giữ chiều ảnh như lúc xem trước. */
  async function takePhoto() {
    const element = video.current;
    if (!element) return;
    const stream = element.srcObject;
    try {
      const photo = await captureTryOnFrame(element, facing === 'user');
      if (video.current !== element || element.srcObject !== stream || !isTryOnFrameReady(element)) return;
      onPhoto({
        previewUri: URL.createObjectURL(photo.blob),
        uploadFile: { blob: photo.blob, fileName: photo.fileName, mimeType: photo.blob.type },
      });
    } catch (error) {
      if (video.current === element) onError(error instanceof Error ? error.message : 'Không thể chụp ảnh.');
    }
  }

  return (
    <View style={styles.camera}>
      <View style={[styles.preview, { height }]}>
        <video
          ref={video}
          muted
          playsInline
          onPlaying={() => setReady(isTryOnFrameReady(video.current))}
          onWaiting={() => {
            cancel();
            setReady(false);
          }}
          onPause={() => {
            cancel();
            setReady(false);
          }}
          aria-label="Video camera"
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: facing === 'user' ? 'scaleX(-1)' : undefined,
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
          setReady(false);
          setFacing((value) => (value === 'user' ? 'environment' : 'user'));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  camera: { width: '100%', gap: 8 },
  preview: { overflow: 'hidden', borderRadius: 8, backgroundColor: '#121815' },
});
