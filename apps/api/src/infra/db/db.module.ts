import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';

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
export class DbModule implements OnModuleDestroy {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}
