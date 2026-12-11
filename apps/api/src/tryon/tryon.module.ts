import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { DatabaseModule } from '../database/database.module';
import { TryOnController } from './tryon.controller';
import { TRY_ON_PROVIDER } from './tryon-provider';
import { TryOnService } from './tryon.service';
import { WorkerTryOnProvider } from './worker-tryon.provider';
import { FashnColabProvider, usesFashn } from './fashn-colab.provider';

@Module({
  imports: [DatabaseModule, AuthModule, CatalogModule],
  controllers: [TryOnController],
  providers: [
    TryOnService,
    FashnColabProvider,
    WorkerTryOnProvider,
    {
      provide: TRY_ON_PROVIDER,
      inject: [FashnColabProvider, WorkerTryOnProvider],
      useFactory: (fashn: FashnColabProvider, legacy: WorkerTryOnProvider) => usesFashn() ? fashn : legacy,
    },
  ],
})
export class TryOnModule {}
