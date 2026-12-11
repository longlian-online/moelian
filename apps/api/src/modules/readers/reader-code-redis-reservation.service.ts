import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { RedisService } from '#infra/redis/redis.service.ts';

import { RELEASE_READER_CODE, RESERVE_READER_CODE } from './reader-code-redis-scripts.helper.ts';
import { readerCodeRedisKeys } from './reader-code.helper.ts';
import { READER_CODE_COOLDOWN_SECONDS, READER_CODE_TTL_MS } from './readers.constants.ts';

@Injectable()
export class ReaderCodeRedisReservationService {
  constructor(
    private readonly config: AppConfigService,
    private readonly redis: RedisService,
  ) {}

  get enabled(): boolean {
    return this.redis.enabled;
  }

  async reserve(email: string, id: string, digest: string): Promise<void> {
    const keys = readerCodeRedisKeys(this.config.auth.jwtSecret, email);
    const result = await this.redis.client.eval(
      RESERVE_READER_CODE,
      keys.length,
      ...keys,
      id,
      digest,
      READER_CODE_TTL_MS,
      READER_CODE_COOLDOWN_SECONDS * 1000,
    );
    if (result !== 1) throw new AppError('TOO_MANY_REQUESTS', '请等待 60 秒后再获取验证码');
  }

  async release(email: string, id: string): Promise<void> {
    const [key] = readerCodeRedisKeys(this.config.auth.jwtSecret, email);
    await this.redis.client.eval(RELEASE_READER_CODE, 1, key, id);
  }
}
