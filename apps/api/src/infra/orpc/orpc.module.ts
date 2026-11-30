import { Global, Module } from '@nestjs/common';
import { ORPCModule } from '@orpc/nest';
import { ORPCError } from '@orpc/server';

import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { getRequestContext } from '../observability/request-context.ts';
import { AppDomainError, toOrpcError } from './domain-error.ts';

@Global()
@Module({
  imports: [
    ORPCModule.forRootAsync({
      useFactory: () => ({
        // 必须显式注入 ERROR_STATUS_MAP，否则领域错误（如 WORK_TITLE_CONFLICT）在运行期会退化为 500。
        errorStatusMap: ERROR_STATUS_MAP,
        clientInterceptors: [
          async (options) => {
            try {
              return await options.next();
            } catch (error: unknown) {
              const translated = error instanceof AppDomainError ? toOrpcError(error) : error;
              const requestContext = getRequestContext();
              if (requestContext) {
                if (translated instanceof ORPCError) {
                  const errorCode: unknown = translated.code;
                  if (typeof errorCode === 'string') {
                    requestContext.errorCode = errorCode;
                    const status = ERROR_STATUS_MAP[errorCode] ?? 500;
                    if (status >= 500) {
                      requestContext.systemError = true;
                    }
                  }
                } else {
                  requestContext.systemError = true;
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
