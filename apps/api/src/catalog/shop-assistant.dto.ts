import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ShopSearchQuery {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  q?: string;
}

export class ShopChatDto {
  @IsString()
  @MinLength(2)
  @MaxLength(400)
  message!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  context?: string;
}

export class SizeAdviceDto {
  @Matches(/^[1-9][0-9]{0,19}$/)
  productId!: string;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(250)
  waist?: number;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(250)
  chest?: number;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(250)
  hip?: number;
}
