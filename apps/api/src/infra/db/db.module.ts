import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import type { DbClient } from '@moelian/db';
import { createPrismaClient } from '@moelian/db';

import { DB_CLIENT } from './db.tokens.ts';

@Global()
@Module({
  providers: [
    {
      provide: DB_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): DbClient =>
        createPrismaClient({
          connectionString: config.database.url,
        }),
    },
  ],
  exports: [DB_CLIENT],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  // 晚于 onModuleDestroy / beforeApplicationShutdown，确保运行中任务收尾后再断开连接池。
  async onApplicationShutdown(): Promise<void> {
    await this.db.$disconnect();
  }
}
