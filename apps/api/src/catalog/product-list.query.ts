import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const PRODUCT_SORTS = ['NEWEST', 'PRICE_ASC', 'PRICE_DESC', 'POPULAR'] as const;
type ProductSort = (typeof PRODUCT_SORTS)[number];

// Chỉ chuyển chuỗi chữ số thập phân của query thành số.
function decimalInteger(value: unknown): number {
  return typeof value === 'string' && /^\d+$/.test(value)
    ? Number(value)
    : Number.NaN;
}

export class CatalogPageQuery {
  @Transform(({ value }) => decimalInteger(value))
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  page = 1;

  @Transform(({ value }) => decimalInteger(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class ProductListQuery extends CatalogPageQuery {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  q?: string;

  @IsOptional()
  @Matches(/^[1-9][0-9]{0,19}$/)
  categoryId?: string;

  @IsOptional()
  @IsIn(['MEN', 'WOMEN', 'UNISEX'])
  audience?: 'MEN' | 'WOMEN' | 'UNISEX';

  @IsOptional()
  @IsString()
  @MinLength(1)
  size?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  color?: string;

  @IsOptional()
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  minPrice?: string;

  @IsOptional()
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  maxPrice?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  inStock?: 'true' | 'false';

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  material?: string;

  @IsOptional()
  @Transform(({ value }) => decimalInteger(value))
  @IsInt()
  @Min(1)
  @Max(5)
  minRating?: number;

  @IsOptional()
  @IsIn(['summer', 'winter'])
  season?: 'summer' | 'winter';

  @IsIn(PRODUCT_SORTS)
  sort: ProductSort = 'NEWEST';
}

export class AdminProductListQuery extends CatalogPageQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Matches(/^[1-9][0-9]{0,19}$/)
  categoryId?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';

  @IsOptional()
  @IsIn(['LOW', 'OUT', 'AVAILABLE'])
  stock?: 'LOW' | 'OUT' | 'AVAILABLE';
}
