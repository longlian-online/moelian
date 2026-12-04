import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';

import { ErrorHandlerService } from './error-handler.service.ts';
import { GlobalExceptionFilter } from './global-exception.filter.ts';

@Global()
@Module({
  providers: [
    ErrorHandlerService,
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
  ],
  exports: [ErrorHandlerService],
})
export class ErrorsModule {}
