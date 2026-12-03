import { Global, Module, OnApplicationShutdown } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { initializeTelemetry, shutdownTelemetry } from '../../instrumentation.ts';
import { AppLoggerService } from './logger.service.ts';
import { TelemetryInterceptor } from './telemetry.interceptor.ts';

@Global()
@Module({
  providers: [
    AppLoggerService,
    {
      provide: APP_INTERCEPTOR,
      useClass: TelemetryInterceptor,
    },
  ],
  exports: [AppLoggerService],
})
export class ObservabilityModule implements OnApplicationShutdown {
  constructor() {
    initializeTelemetry();
  }

  async onApplicationShutdown(): Promise<void> {
    await shutdownTelemetry();
  }
}
