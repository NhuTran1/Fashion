import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Address } from '../generated/prisma/client';
import type {
  AddressPartsDto,
  CreateAddressDto,
  DeliveryPointDto,
  UpdateAddressDto,
} from './address.dto';
import { DatabaseService } from '../database/database.service';

type Point = { latitude: number; longitude: number };

export function storeLocation() {
  const parsed = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(
    process.env.STORE_LOCATION?.trim() ?? '',
  );
  const point = parsed
    ? { latitude: Number(parsed[1]), longitude: Number(parsed[2]) }
    : null;
  if (
    point &&
    Math.abs(point.latitude) <= 90 &&
    Math.abs(point.longitude) <= 180
  )
    return {
      ...point,
      label: process.env.STORE_LOCATION_LABEL?.trim() || 'Cửa hàng',
      demo: false,
    };
  return {
    latitude: 10.7769,
    longitude: 106.7009,
    label: 'Điểm gửi demo tại TP.HCM',
    demo: true,
  };
}

export function readDeliveryPoint(
  value: Prisma.JsonValue | null,
): Point | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { latitude, longitude } = value;
  if (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  )
    return { latitude, longitude };
}

function distanceKm(from: Point, to: Point) {
  const rad = Math.PI / 180;
  const deltaLat = (to.latitude - from.latitude) * rad;
  const deltaLon = (to.longitude - from.longitude) * rad;
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(from.latitude * rad) *
      Math.cos(to.latitude * rad) *
      Math.sin(deltaLon / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a))) * 10) / 10;
}

/** Trả tọa độ và khoảng cách cho địa chỉ thuộc phiên hiện tại. */
function publicAddress({
  id,
  name,
  phone,
  addressText,
  isDefault,
  deliveryPoint,
  addressParts,
}: Address) {
  const point = readDeliveryPoint(deliveryPoint);
  return {
    id: id.toString(),
    name,
    phone,
    addressText,
    isDefault,
    ...(point
      ? { deliveryPoint: point, distanceKm: distanceKm(storeLocation(), point) }
      : {}),
    ...(addressParts ? { addressParts } : {}),
  };
}

function locationData(
  deliveryPoint?: DeliveryPointDto | null,
  addressParts?: AddressPartsDto | null,
) {
  const parts = addressParts && {
    street: addressParts.street.trim(),
    ward: addressParts.ward.trim(),
    province: addressParts.province.trim(),
  };
  if (parts && Object.values(parts).some((value) => !value))
    throw new BadRequestException();
  return {
    deliveryPoint:
      deliveryPoint === null
        ? Prisma.DbNull
        : deliveryPoint && {
            latitude: deliveryPoint.latitude,
            longitude: deliveryPoint.longitude,
          },
    addressParts: parts === null ? Prisma.DbNull : parts,
    ...(parts
      ? { addressText: [parts.street, parts.ward, parts.province].join(', ') }
      : {}),
  };
}

// MySQL TEXT giới hạn theo byte, nên chuỗi Unicode cần kiểm tra theo UTF-8.
function validateAddressText(value: string | undefined): void {
  if (value !== undefined && Buffer.byteLength(value, 'utf8') > 65_535)
    throw new BadRequestException();
}

@Injectable()
export class MeService {
  constructor(private readonly database: DatabaseService) {}

  /** Chỉ đọc địa chỉ gắn với ID lấy từ phiên đã xác thực. */
  async listAddresses(userId: bigint) {
    const addresses = await this.database.client.address.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
    });
    return addresses.map(publicAddress);
  }

  /** Tạo địa chỉ thuộc Customer đang đăng nhập. */
  async createAddress(
    userId: bigint,
    { deliveryPoint, addressParts, ...data }: CreateAddressDto,
  ) {
    validateAddressText(data.addressText);
    const address = await this.database.client.address.create({
      data: { ...data, ...locationData(deliveryPoint, addressParts), userId },
    });
    return publicAddress(address);
  }

  /** Cập nhật địa chỉ với điều kiện sở hữu trong cùng thao tác Prisma. */
  async updateAddress(userId: bigint, id: bigint, data: UpdateAddressDto) {
    if (Object.values(data).every((value) => value === undefined))
      throw new BadRequestException();
    validateAddressText(data.addressText);

    try {
      const { deliveryPoint, addressParts, ...fields } = data;
      const address = await this.database.client.address.update({
        where: { id, userId },
        data: { ...fields, ...locationData(deliveryPoint, addressParts) },
      });
      return publicAddress(address);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw new NotFoundException();
      throw error;
    }
  }
  /** Chỉ xóa địa chỉ có cùng chủ sở hữu. */
  async removeAddress(userId: bigint, id: bigint): Promise<void> {
    const removed = await this.database.client.address.deleteMany({
      where: { id, userId },
    });
    if (removed.count !== 1) throw new NotFoundException();
  }
}
