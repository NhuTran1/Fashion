import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export const TRYON_GARMENT_TYPES = [
  'upper_body',
  'lower_body',
  'full_body',
] as const;
export type TryOnGarmentType = (typeof TRYON_GARMENT_TYPES)[number];

export const TRYON_ASPECT_RATIOS = ['3:4', '9:16'] as const;
export type TryOnAspectRatio = (typeof TRYON_ASPECT_RATIOS)[number];

export const EXTRACT_TARGET_MODES = ['upper', 'full', 'accessories'] as const;
export type ExtractTargetMode = (typeof EXTRACT_TARGET_MODES)[number];

/** Payload khởi tạo job thử đồ AI kèm ảnh người, bối cảnh tùy chọn và tỷ lệ đầu ra. */
export class CreateTryOnJobDto {
  @IsString()
  @Matches(/^person-[a-f0-9-]+\.(jpg|png)$/)
  personImageKey!: string;

  @IsOptional()
  @IsString()
  @Matches(/^bg-[a-f0-9-]+\.(jpg|png)$/)
  backgroundImageKey?: string;

  @IsString()
  @Matches(/^[1-9][0-9]*$/)
  productId!: string;

  @IsString()
  @Matches(/^[1-9][0-9]*$/)
  variantId!: string;

  @IsIn(TRYON_GARMENT_TYPES)
  garmentType!: TryOnGarmentType;

  @IsOptional()
  @IsIn(TRYON_ASPECT_RATIOS)
  aspectRatio?: TryOnAspectRatio;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  prompt?: string;
}

/** Payload tách trang phục Ghost Mannequin cho Admin Catalog Studio. */
export class ExtractGarmentDto {
  @IsOptional()
  @IsIn(EXTRACT_TARGET_MODES)
  targetMode?: ExtractTargetMode;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  prompt?: string;
}
