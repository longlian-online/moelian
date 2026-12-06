import { Global, Module } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { CosObjectStorageService } from './cos-object-storage.service.ts';
import { LocalObjectStorageService } from './local-object-storage.service.ts';
import { LocalStorageDevController } from './local-storage-dev.controller.ts';
import { ObjectStorageService } from './object-storage.service.ts';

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
  ],
  exports: [ObjectStorageService],
})
export class StorageModule {}
