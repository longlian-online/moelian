import { Global, Module } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { createUploadStorageOrchestrator } from '@moelian/upload-engine/server';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { CdnUrlSigner } from './cdn-url-signer.ts';
import { CosObjectStorageService } from './cos-object-storage.service.ts';
import { LocalObjectStorageService } from './local-object-storage.service.ts';
import { LocalStorageDevController } from './local-storage-dev.controller.ts';
import { ObjectStorageService } from './object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from './storage.tokens.ts';

@Global()
@Module({
  controllers: [LocalStorageDevController],
  providers: [
    {
      provide: ObjectStorageService,
      inject: [AppConfigService, AppLoggerService],
      useFactory: (config: AppConfigService, logger: AppLoggerService): ObjectStorageService =>
        config.storage.driver === 'local'
          ? new LocalObjectStorageService(config, logger)
          : new CosObjectStorageService(config, logger),
    },
    {
      provide: CdnUrlSigner,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): CdnUrlSigner =>
        new CdnUrlSigner({
          enabled: config.storage.driver === 'cos' && config.cdn.enabled,
          urlPrefix: config.cdn.urlPrefix,
          authKey: config.cdn.authKey,
          authTtlSeconds: config.cdn.authTtlSeconds,
          urlReusePercent: config.cdn.urlReusePercent,
        }),
    },
    {
      provide: UPLOAD_STORAGE_ORCHESTRATOR,
      inject: [ObjectStorageService],
      useFactory: (storage: ObjectStorageService): UploadStorageOrchestrator =>
        createUploadStorageOrchestrator(storage),
    },
  ],
  exports: [ObjectStorageService, CdnUrlSigner, UPLOAD_STORAGE_ORCHESTRATOR],
})
export class StorageModule {}
