import { Global, Module } from '@nestjs/common';
import { ORPCModule } from '@orpc/nest';
import { ORPCError } from '@orpc/server';

import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { AppLoggerService } from '../observability/logger.service.ts';
import { getRequestContext } from '../observability/request-context.ts';
import { AppDomainError, toOrpcError } from './domain-error.ts';

@Global()
@Module({
  imports: [
    ORPCModule.forRootAsync({
      inject: [AppLoggerService],
      useFactory: (logger: AppLoggerService) => ({
        // 必须显式注入 ERROR_STATUS_MAP，否则领域错误（如 WORK_TITLE_CONFLICT）在运行期会退化为 500。
        errorStatusMap: ERROR_STATUS_MAP,
        routingInterceptors: [
          async (options) => {
            if (getRequestContext()?.emptyBodyConsumed) {
              return options.next({
                ...options,
                request: {
                  ...options.request,
                  resolveBody: () => Promise.resolve(undefined),
                },
              });
            }
            return options.next();
          },
        ],
        clientInterceptors: [
          async (options) => {
            try {
              return await options.next();
            } catch (error: unknown) {
              const translated = error instanceof AppDomainError ? toOrpcError(error) : error;
              const requestContext = getRequestContext();
              let isServerError = true;

              if (translated instanceof ORPCError) {
                const errorCode: unknown = translated.code;
                if (typeof errorCode === 'string') {
                  if (requestContext) {
                    requestContext.errorCode = errorCode;
                  }
                  const status = ERROR_STATUS_MAP[errorCode] ?? 500;
                  isServerError = status >= 500;
                }
              }

              if (isServerError && requestContext) {
                requestContext.systemError = true;
                if (requestContext.span && !requestContext.exceptionRecorded) {
                  requestContext.exceptionRecorded = true;
                  requestContext.span.recordException({
                    name: translated instanceof Error ? translated.name : 'Error',
                    message: '服务端请求处理失败',
                  });
                }
                if (!requestContext.errorLogged) {
                  requestContext.errorLogged = true;
                  // 在 @orpc/nest 包装成无 cause 的 ORPCHttpException 前记录原始异常与堆栈，保留脱敏后的排查上下文。
                  logger.error('服务端请求处理异常', {
                    event: 'server.error',
                    error: translated,
                  });
                }
              }

              throw translated;
            }
          },
        ],
      }),
    }),
  ],
  exports: [ORPCModule],
})
export class AppOrpcModule {}
