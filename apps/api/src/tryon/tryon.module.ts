import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { DatabaseModule } from '../database/database.module';
import { TryOnController } from './tryon.controller';
import { TryOnService } from './tryon.service';

@Module({
  imports: [DatabaseModule, AuthModule, CatalogModule],
  controllers: [TryOnController],
  providers: [TryOnService],
})
export class TryOnModule {}
