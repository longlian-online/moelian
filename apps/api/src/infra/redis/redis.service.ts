import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly connection: Redis | null;

  constructor(config: AppConfigService) {
    this.connection = config.redisUrl
      ? new Redis(config.redisUrl, {
          lazyConnect: true,
          connectTimeout: 3_000,
          commandTimeout: 3_000,
          maxRetriesPerRequest: 1,
          autoResendUnfulfilledCommands: false,
        })
      : null;
  }

  get enabled(): boolean {
    return this.connection !== null;
  }

  get client(): Redis {
    if (this.connection === null) throw new Error('Redis 尚未配置');
    return this.connection;
  }

  onModuleDestroy(): void {
    this.connection?.disconnect();
  }
}
