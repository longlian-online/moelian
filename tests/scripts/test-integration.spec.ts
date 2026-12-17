import { describe, expect, it } from 'vitest';

import {
  assertIsolatedTestDatabaseUrl,
  assertLocalRedisUrl,
  buildDefaultTestDatabaseUrl,
  buildDefaultTestRedisUrl,
  DEFAULT_TEST_DB_NAME,
  resolveIntegrationTarget,
} from '../../scripts/test-integration.mts';

describe('assertIsolatedTestDatabaseUrl & assertLocalRedisUrl', () => {
  it('允许本地隔离库（以 _test 结尾）并拒绝开发库、远端库或 host 覆写参数', () => {
    expect(assertIsolatedTestDatabaseUrl(buildDefaultTestDatabaseUrl(55_432))).toEqual({
      url: `postgresql://moelian:moelian@127.0.0.1:55432/${DEFAULT_TEST_DB_NAME}?schema=public`,
      databaseName: DEFAULT_TEST_DB_NAME,
    });

    expect(() =>
      assertIsolatedTestDatabaseUrl('postgresql://moelian:moelian@127.0.0.1:55432/moelian'),
    ).toThrow('non-isolated database');

    expect(() =>
      assertIsolatedTestDatabaseUrl('postgresql://moelian:moelian@db.example.com:5432/api_test'),
    ).toThrow('non-local database');

    expect(() =>
      assertIsolatedTestDatabaseUrl(
        'postgresql://moelian:moelian@127.0.0.1:55432/moelian_api_test?host=remote.example.com',
      ),
    ).toThrow('non-local database');

    expect(() =>
      assertIsolatedTestDatabaseUrl('postgresql://moelian:moelian@127.0.0.1:55432/bad-name_test'),
    ).toThrow('non-isolated database');
  });

  it('仅允许本机 Redis 连接地址', () => {
    expect(assertLocalRedisUrl(buildDefaultTestRedisUrl(56_379))).toBe('redis://127.0.0.1:56379');
    expect(assertLocalRedisUrl('redis://localhost:6379')).toBe('redis://localhost:6379');
    expect(() => assertLocalRedisUrl('redis://redis.prod.example.com:6379')).toThrow(
      'non-local Redis host',
    );
    expect(() => assertLocalRedisUrl('http://127.0.0.1:56379')).toThrow('redis:// or rediss://');
  });
});

describe('resolveIntegrationTarget', () => {
  it('默认推导 compose 端口与隔离测试库并启用 compose 接管', () => {
    const target = resolveIntegrationTarget({ env: {} });
    expect(target).toEqual({
      databaseUrl: 'postgresql://moelian:moelian@127.0.0.1:55432/moelian_api_test?schema=public',
      databaseName: 'moelian_api_test',
      redisUrl: 'redis://127.0.0.1:56379',
      dbPort: 55_432,
      redisPort: 56_379,
      needsComposePostgres: true,
      needsComposeRedis: true,
    });
  });

  it('支持自定义端口与非 compose 本机测试库（自动跳过 compose 接管）', () => {
    const target = resolveIntegrationTarget({
      dotEnvVars: { MOELIAN_DB_PORT: '55440', MOELIAN_REDIS_PORT: '56390' },
      env: {
        API_TEST_DATABASE_URL: 'postgresql://postgres:pass@127.0.0.1:5432/custom_api_test',
        API_TEST_REDIS_URL: 'redis://127.0.0.1:6379',
      },
    });
    expect(target.dbPort).toBe(55_440);
    expect(target.redisPort).toBe(56_390);
    expect(target.databaseName).toBe('custom_api_test');
    expect(target.needsComposePostgres).toBe(false);
    expect(target.needsComposeRedis).toBe(false);
  });
});
