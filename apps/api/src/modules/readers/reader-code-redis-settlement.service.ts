import { Injectable } from '@nestjs/common';

import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { RedisService } from '#infra/redis/redis.service.ts';

import { SETTLE_READER_CODE } from './reader-code-redis-scripts.helper.ts';
import type { ReaderCodeClaim } from './reader-code-redis-verification.service.ts';

@Injectable()
export class ReaderCodeRedisSettlementService {
  constructor(
    private readonly redis: RedisService,
    private readonly logger: AppLoggerService,
  ) {}

  async finish({ keys, id, owner }: ReaderCodeClaim, committed: boolean): Promise<void> {
    const args = [owner, Number(committed), id];
    try {
      await this.redis.client.eval(SETTLE_READER_CODE, keys.length, ...keys, ...args);
    } catch {
      this.logger.warn('Redis 验证码清理失败，将等待记录自动过期');
    }
  }
}
