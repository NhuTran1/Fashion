import {
  IsBoolean,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsObject,
  IsOptional,
  ValidateNested,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { Type } from 'class-transformer';

export class DeliveryPointDto {
  @IsNumber()
  @IsLatitude()
  latitude!: number;

  @IsNumber()
  @IsLongitude()
  longitude!: number;
}

export class AddressPartsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(220)
  street!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  ward!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  province!: string;
}

class AddressLocationDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeliveryPointDto)
  deliveryPoint?: DeliveryPointDto | null;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AddressPartsDto)
  addressParts?: AddressPartsDto | null;
}

// DTO giới hạn các trường địa chỉ mà Customer có thể gửi.
export class CreateAddressDto extends AddressLocationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(32)
  phone!: string;

  @IsString()
  @MinLength(1)
  addressText!: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsBoolean()
  isDefault?: boolean;
}

// PATCH phân biệt trường vắng mặt với null để giữ đúng contract.
export class UpdateAddressDto extends AddressLocationDto {
  @ValidateIf((_body, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  name?: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  phone?: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  addressText?: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsBoolean()
  isDefault?: boolean;
}
