import type { IncomingMessage } from 'node:http';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  StreamableFile,
  UnprocessableEntityException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthService } from '../auth/auth.service';
import { requireJson, requireSessionCredentials } from '../auth/session-http';
import { AdminWebGuard } from '../catalog/admin-web.guard';
import {
  MAX_PRODUCT_IMAGE_BYTES,
  type UploadedProductImage,
} from '../catalog/product-image-policy';
import { CreateTryOnJobDto, ExtractGarmentDto } from './tryon.dto';
import { TryOnService } from './tryon.service';

@Controller('tryon')
export class TryOnController {
  constructor(
    private readonly tryOn: TryOnService,
    private readonly auth: AuthService,
  ) {}

  /** Trả cấu hình tính năng AI Try-On công khai (tắt mặc định theo AC-14). */
  @Get('config')
  @Header('Cache-Control', 'no-store')
  getConfig() {
    return this.tryOn.getConfig();
  }

  /** Tải ảnh nhân vật mẫu kèm consent bắt buộc để thử đồ. */
  @Post('persons')
  @UseInterceptors(
    FileInterceptor('file', {
      preservePath: true,
      limits: {
        fileSize: MAX_PRODUCT_IMAGE_BYTES + 1,
        files: 1,
        fields: 2,
        fieldSize: 2048,
        parts: 4,
      },
    }),
  )
  async uploadPersonPhoto(
    @Req() request: IncomingMessage,
    @UploadedFile() file: UploadedProductImage | undefined,
    @Body('consent') consent: unknown,
    @Body('handLandmarks') handLandmarks: unknown,
  ) {
    const { token, channel } = requireSessionCredentials(request, 'write');
    const session = await this.auth.requireActiveSession(token, channel);
    if (!file || !Buffer.isBuffer(file.buffer)) throw new BadRequestException();
    return this.tryOn.storeTempPhoto(session.userId, file, consent, 'person', handLandmarks);
  }

  /** Tải ảnh bối cảnh tham chiếu tùy chọn (studio, phòng, gương...) theo chủ sở hữu. */
  @Post('backgrounds')
  @UseInterceptors(
    FileInterceptor('file', {
      preservePath: true,
      limits: {
        fileSize: MAX_PRODUCT_IMAGE_BYTES + 1,
        files: 1,
        fields: 1,
        parts: 2,
      },
    }),
  )
  async uploadBackgroundPhoto(
    @Req() request: IncomingMessage,
    @UploadedFile() file: UploadedProductImage | undefined,
  ) {
    const { token, channel } = requireSessionCredentials(request, 'write');
    const session = await this.auth.requireActiveSession(token, channel);
    if (!this.tryOn.allowsReferenceOptions()) {
      throw new UnprocessableEntityException('FASHN không hỗ trợ ảnh nền tham chiếu.');
    }
    if (!file || !Buffer.isBuffer(file.buffer)) throw new BadRequestException();
    return this.tryOn.storeTempPhoto(session.userId, file, true, 'background');
  }

  /** Khởi tạo job thử đồ bất đồng bộ (HTTP 202). */
  @Post('jobs')
  @HttpCode(202)
  async createJob(
    @Req() request: IncomingMessage,
    @Body() dto: CreateTryOnJobDto,
  ) {
    requireJson(request);
    const { token, channel } = requireSessionCredentials(request, 'write');
    const session = await this.auth.requireActiveSession(token, channel);
    return this.tryOn.createJob(session.userId, dto);
  }

  /** Đọc tiến độ và URL kết quả của job thử đồ thuộc chính người dùng. */
  @Get('jobs/:jobId')
  @Header('Cache-Control', 'no-store')
  async getJob(@Req() request: IncomingMessage, @Param('jobId') jobId: string) {
    const { token, channel } = requireSessionCredentials(request, 'read');
    const session = await this.auth.requireActiveSession(token, channel);
    return this.tryOn.getJob(session.userId, jobId);
  }

  /** Xóa ảnh người dùng và các kết quả tạo từ ảnh đó. */
  @Delete('persons/:key')
  @HttpCode(204)
  async deletePhoto(
    @Req() request: IncomingMessage,
    @Param('key') key: string,
  ) {
    const { token, channel } = requireSessionCredentials(request, 'write');
    const session = await this.auth.requireActiveSession(token, channel);
    await this.tryOn.deletePhoto(session.userId, key);
  }

  /** Xóa riêng một lượt thử đồ thuộc chủ tài khoản. */
  @Delete('jobs/:jobId')
  @HttpCode(204)
  async deleteJob(
    @Req() request: IncomingMessage,
    @Param('jobId') jobId: string,
  ) {
    const { token, channel } = requireSessionCredentials(request, 'write');
    const session = await this.auth.requireActiveSession(token, channel);
    await this.tryOn.deleteJob(session.userId, jobId);
  }

  /** Trả ảnh biến thể đầu tiên (alias tương thích). */
  @Get('jobs/:jobId/result')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  async readFirstResult(
    @Req() request: IncomingMessage,
    @Param('jobId') jobId: string,
  ) {
    const { token, channel } = requireSessionCredentials(request, 'read');
    const session = await this.auth.requireActiveSession(token, channel);
    const { bytes, contentType } = await this.tryOn.readResult(
      session.userId,
      jobId,
      0,
    );
    return new StreamableFile(bytes, {
      type: contentType,
      length: bytes.length,
    });
  }

  /** Trả ảnh kết quả theo chỉ số biến thể (0 hoặc 1), chỉ phục vụ chủ sở hữu. */
  @Get('jobs/:jobId/result/:index')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  async readIndexedResult(
    @Req() request: IncomingMessage,
    @Param('jobId') jobId: string,
    @Param('index') indexStr: string,
  ) {
    if (!/^[01]$/.test(indexStr)) throw new NotFoundException();
    const { token, channel } = requireSessionCredentials(request, 'read');
    const session = await this.auth.requireActiveSession(token, channel);
    const { bytes, contentType } = await this.tryOn.readResult(
      session.userId,
      jobId,
      Number(indexStr),
    );
    return new StreamableFile(bytes, {
      type: contentType,
      length: bytes.length,
    });
  }

  /** Admin Catalog Studio: Tách trang phục Ghost Mannequin nền trắng từ ảnh mẫu. */
  @Post('admin/extract-garment')
  @UseGuards(AdminWebGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      preservePath: true,
      limits: {
        fileSize: MAX_PRODUCT_IMAGE_BYTES + 1,
        files: 1,
        fields: 3,
        parts: 4,
      },
    }),
  )
  extractGarment(
    @UploadedFile() file: UploadedProductImage | undefined,
    @Body() dto: ExtractGarmentDto,
  ) {
    if (!file || !Buffer.isBuffer(file.buffer)) throw new BadRequestException();
    return this.tryOn.extractGarmentGhostMannequin(
      file,
      dto.targetMode,
      dto.prompt,
    );
  }
}
