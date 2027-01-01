import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { DbClient, DbRuntimeLog } from '@moelian/db';
import { createPrismaClient } from '@moelian/db';

import { createDbOtelMiddleware } from './db-otel.middleware.ts';
import { DB_CLIENT } from './db.tokens.ts';

const createPrismaRuntimeLog = (logger: AppLoggerService): DbRuntimeLog => ({
  info: (event) => logger.log(event, 'PrismaRuntime'),
  warn: (event) => logger.warn(event, 'PrismaRuntime'),
  error: (event) => logger.error(event, 'PrismaRuntime'),
  debug: (event) => logger.debug(event, 'PrismaRuntime'),
});

@Global()
@Module({
  providers: [
    {
      provide: DB_CLIENT,
      inject: [AppConfigService, { token: AppLoggerService, optional: true }],
      useFactory: (config: AppConfigService, logger?: AppLoggerService): DbClient =>
        createPrismaClient(
          { connectionString: config.database.url },
          {
            middleware: [createDbOtelMiddleware()],
            ...(logger ? { log: createPrismaRuntimeLog(logger) } : {}),
          },
        ),
    },
  ],
  exports: [DB_CLIENT],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  // 晚于 onModuleDestroy / beforeApplicationShutdown，确保运行中任务收尾后再断开连接池。
  async onApplicationShutdown(): Promise<void> {
    await this.db.close();
  }
}
