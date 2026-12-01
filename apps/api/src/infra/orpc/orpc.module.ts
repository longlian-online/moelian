import { Global, Module } from '@nestjs/common';
import { ORPCModule } from '@orpc/nest';

import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { ErrorHandlerService } from '../errors/error-handler.ts';
import { ErrorsModule } from '../errors/errors.module.ts';
import { getRequestContext } from '../observability/request-context.ts';

@Global()
@Module({
  imports: [
    ErrorsModule,
    ORPCModule.forRootAsync({
      inject: [ErrorHandlerService],
      useFactory: (errorHandler: ErrorHandlerService) => ({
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
              throw errorHandler.translateForOrpc(error);
            }
          },
        ],
      }),
    }),
  ],
  exports: [ORPCModule],
})
export class AppOrpcModule {}
