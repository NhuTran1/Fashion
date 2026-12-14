import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsInt,
  Matches,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { VARIANT_ID_PATTERN } from '../cart/cart.dto';

class ReorderLineDto {
  @Matches(VARIANT_ID_PATTERN)
  orderItemId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;
}

export class ReorderDto {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ArrayUnique((line: ReorderLineDto) => line?.orderItemId)
  @ValidateNested({ each: true })
  @Type(() => ReorderLineDto)
  items?: ReorderLineDto[];
}
