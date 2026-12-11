import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeResponse } from '@nestjs/platform-node';
import { ORPCHttpException } from '@orpc/nest';

import { ErrorHandlerService } from './error-handler.service.ts';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly errorHandler: ErrorHandlerService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const { httpAdapter } = this.httpAdapterHost;
    const response = host.switchToHttp().getResponse<NodeResponse>();

    if (exception instanceof ORPCHttpException) {
      const resolved = this.errorHandler.resolveOrpcHttpException(exception);
      httpAdapter.reply(response, resolved.body, resolved.status);
      return;
    }

    const resolved = this.errorHandler.resolveHttpError(exception);
    httpAdapter.reply(response, resolved.body, resolved.status);
  }
}
