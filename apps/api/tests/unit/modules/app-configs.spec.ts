import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import { AccountStatus } from '@moelian/contracts/common';
import { PG_SQLSTATE, SqlQueryError } from '@moelian/db';

import type { FakeRedisController } from '../../helpers/fake-redis.ts';
import { createFakeRedis } from '../../helpers/fake-redis.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const SampleConfigSchema = z.strictObject({
  enabled: z.boolean(),
  limit: z.number().int().positive(),
});

const DEFAULT_SAMPLE = { enabled: true, limit: 10 };

const ENV_CONFIG = { redis: { keyPrefix: 'moelian' } } as unknown as AppConfigService;

const createMockLogger = () => {
  const warn = vi.fn<(...args: Array<unknown>) => void>();
  return {
    warn,
    logger: { warn } as unknown as AppLoggerService,
  };
};

describe('AppConfigsService（PGlite 真实迁移回放 + Redis Cache-Aside）', () => {
  let testDb: PgliteTestDb;
  let fakeRedis: FakeRedisController;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    fakeRedis = createFakeRedis();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    fakeRedis.clear();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('空库读取回填 24h Redis 缓存，set 追加单表版本并主动 DEL 缓存，rollback 生成新版本保留审计链', async () => {
    const admin = await testDb.db.orm.public.Admin.create({
      username: 'cfg_admin',
      password: 'hashed_password',
      nickname: '运营管理员',
      status: AccountStatus.Active,
    });
    const { logger } = createMockLogger();
    const service = new AppConfigsService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    const cacheKey = 'moelian:app-config:demo.cfg';

    const initial = await service.get('demo.cfg', SampleConfigSchema, DEFAULT_SAMPLE);
    expect(initial).toEqual({ version: null, value: DEFAULT_SAMPLE });
    expect(fakeRedis.hasKey(cacheKey)).toBe(true);
    expect(fakeRedis.getTtl(cacheKey)).toBe(86_400);

    const v1 = await service.set(
      'demo.cfg',
      { enabled: false, limit: 25 },
      { schema: SampleConfigSchema, note: '首次调整', operatorId: admin.id },
    );
    expect(v1.version).toBe(1);
    expect(v1.value).toEqual({ enabled: false, limit: 25 });
    expect(v1.operatorNickname).toBe('运营管理员');
    expect(fakeRedis.hasKey(cacheKey)).toBe(false);

    const cachedV1 = await service.get('demo.cfg', SampleConfigSchema, DEFAULT_SAMPLE);
    expect(cachedV1).toEqual({ version: 1, value: { enabled: false, limit: 25 } });
    expect(fakeRedis.hasKey(cacheKey)).toBe(true);

    const v2 = await service.set(
      'demo.cfg',
      { enabled: true, limit: 50 },
      { schema: SampleConfigSchema, note: '二次调整', operatorId: admin.id },
    );
    expect(v2.version).toBe(2);
    expect(fakeRedis.hasKey(cacheKey)).toBe(false);

    const history = await service.listHistory('demo.cfg', SampleConfigSchema, DEFAULT_SAMPLE, {
      page: 1,
      limit: 10,
    });
    expect(history.total).toBe(2);
    expect(
      history.items.map((item) => [item.version, item.isActive, item.operatorNickname]),
    ).toEqual([
      [2, true, '运营管理员'],
      [1, false, '运营管理员'],
    ]);

    const rolled = await service.rollback('demo.cfg', 1, {
      schema: SampleConfigSchema,
      defaultValue: DEFAULT_SAMPLE,
      operatorId: admin.id,
    });
    expect(rolled.version).toBe(3);
    expect(rolled.value).toEqual({ enabled: false, limit: 25 });
    expect(rolled.note).toBe('回滚至 v1');
  });

  it('并发写或遇到 23505 唯一键冲突时自动有界重试，持续冲突时转换为 409 CONFIG_VERSION_CONFLICT', async () => {
    const { logger } = createMockLogger();
    const service = new AppConfigsService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);

    const [r1, r2] = await Promise.all([
      service.set('race.cfg', { enabled: true, limit: 11 }, { schema: SampleConfigSchema }),
      service.set('race.cfg', { enabled: false, limit: 22 }, { schema: SampleConfigSchema }),
    ]);
    expect([r1.version, r2.version].toSorted((a, b) => (a ?? 0) - (b ?? 0))).toEqual([1, 2]);

    const uniqueError = new SqlQueryError('Unique constraint failed', {
      sqlState: PG_SQLSTATE.UNIQUE_VIOLATION,
    });
    const txSpy = vi.spyOn(testDb.db, 'transaction').mockRejectedValueOnce(uniqueError);
    const recovered = await service.set(
      'race.cfg',
      { enabled: true, limit: 33 },
      { schema: SampleConfigSchema },
    );
    expect(recovered.version).toBe(3);
    txSpy.mockRestore();

    const persistentSpy = vi.spyOn(testDb.db, 'transaction').mockRejectedValue(uniqueError);
    await expect(
      service.set('race.cfg', { enabled: true, limit: 44 }, { schema: SampleConfigSchema }),
    ).rejects.toMatchObject({ code: 'CONFIG_VERSION_CONFLICT' });
    persistentSpy.mockRestore();
  });

  it('Redis 异常时自动记录脱敏降级告警并回源 PostgreSQL，回滚不存在版本抛 NOT_FOUND', async () => {
    const { logger, warn } = createMockLogger();
    const service = new AppConfigsService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);

    await service.set('degrade.cfg', { enabled: false, limit: 99 }, { schema: SampleConfigSchema });

    fakeRedis.failNextCommand(new Error('redis timeout'));
    const fallbackRead = await service.get('degrade.cfg', SampleConfigSchema, DEFAULT_SAMPLE);
    expect(fallbackRead).toEqual({ version: 1, value: { enabled: false, limit: 99 } });
    expect(warn).toHaveBeenCalledWith(
      '动态配置 Redis 读写降级',
      expect.objectContaining({
        event: 'app_config.redis_degraded',
        op: 'get',
        key: 'degrade.cfg',
      }),
    );

    await expect(
      service.rollback('degrade.cfg', 99, {
        schema: SampleConfigSchema,
        defaultValue: DEFAULT_SAMPLE,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
