import type { TryOnAspectRatio, TryOnGarmentType } from './tryon.dto';

export const TRY_ON_PROVIDER = Symbol('TryOnProvider');

export interface TryOnImage {
  bytes: Buffer;
  contentType: string;
}

export type TryOnHandLandmarks = [number, number][][];

export interface TryOnProviderInput {
  jobId?: string;
  onProcessing?: () => void;
  personImage: TryOnImage & { filename: string; handLandmarks?: TryOnHandLandmarks };
  backgroundImage?: TryOnImage & { filename: string };
  garment: {
    name: string;
    color: string;
    /** Worker Studio cũ cũng chấp nhận yêu cầu chỉ có metadata trang phục. */
    image?: TryOnImage;
  };
  config: {
    garmentType: TryOnGarmentType;
    aspectRatio: TryOnAspectRatio;
    prompt?: string;
  };
}

/** Ranh giới suy luận cho job Try-On, độc lập với nơi chạy model và lưu ảnh. */
export interface TryOnProvider {
  generate(
    input: TryOnProviderInput,
    signal: AbortSignal,
  ): Promise<readonly TryOnImage[]>;
}
