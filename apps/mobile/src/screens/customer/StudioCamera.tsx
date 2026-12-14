import type { UploadFileInput } from '../../types/api';

export type StudioCameraProps = {
  height: number;
  onPhoto: (photo: { previewUri: string; uploadFile: UploadFileInput }) => void;
  onClose: () => void;
  onError: (message: string) => void;
};

export function StudioCamera(_props: StudioCameraProps) {
  return null;
}
