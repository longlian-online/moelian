import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { RedisService } from '#infra/redis/redis.service.ts';

import { CLAIM_READER_CODE } from './reader-code-redis-scripts.helper.ts';
import { digestReaderCode, readerCodeMatches, readerCodeRedisKeys } from './reader-code.helper.ts';
import { READER_CODE_CLAIM_TTL_MS, READER_CODE_MAX_ATTEMPTS } from './readers.constants.ts';

export interface ReaderCodeClaim {
  keys: ReturnType<typeof readerCodeRedisKeys>;
  id: string;
  owner: string;
}

@Injectable()
export class ReaderCodeRedisVerificationService {
  constructor(
    private readonly config: AppConfigService,
    private readonly redis: RedisService,
  ) {}

  get enabled(): boolean {
    return this.redis.enabled;
  }

  async claim(email: string, code: string): Promise<ReaderCodeClaim | null> {
    const secret = this.config.auth.jwtSecret;
    const keys = readerCodeRedisKeys(secret, email);
    const [id, expected] = await this.redis.client.hmget(keys[0], 'id', 'code_hash');
    if (!id || !expected) return null;
    const owner = randomUUID();
    const matches = readerCodeMatches(expected, digestReaderCode(secret, email, id, code));
    const args = [id, READER_CODE_MAX_ATTEMPTS, Number(matches), owner, READER_CODE_CLAIM_TTL_MS];
    const claimed = await this.redis.client.eval(CLAIM_READER_CODE, keys.length, ...keys, ...args);
    return claimed === 1 ? { keys, id, owner } : null;
  }
}
