import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseEnv, resolveLocalEnvCandidates } from '../../../src/infra/config/env.schema.ts';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test',
  JWT_SECRET: 'test-jwt-secret-must-be-at-least-32-characters-long',
};

describe('parseEnv', () => {
  it('解析默认配置并生成只读配置对象', () => {
    const config = parseEnv(BASE_ENV);

    expect(config.nodeEnv).toBe('development');
    expect(config.isProduction).toBe(false);
    expect(config.api).toEqual({
      host: '127.0.0.1',
      port: 3001,
      trustProxy: 'loopback',
    });
    expect(config.auth.accessTokenTtlSeconds).toBe(900);
    expect(config.auth.refreshTokenTtlSeconds).toBe(604_800);
    expect(config.auth.refreshCookieName).toBe('moelian_refresh');
    expect(config.auth.refreshCookiePath).toBe('/auth');
    expect(config.docs.enabled).toBe(false);
    expect(config.cleanup.cronEnabled).toBe(false);
    expect(config.cors.allowedOrigins).toEqual(['http://localhost:3000', 'http://localhost:5173']);
  });

  it('拒绝 API_TRUST_PROXY 传入数字跳数，接受网段列表和 false', () => {
    expect(() => parseEnv({ ...BASE_ENV, API_TRUST_PROXY: '1' })).toThrow('数字跳数');
    expect(() => parseEnv({ ...BASE_ENV, API_TRUST_PROXY: 'loopback, 2' })).toThrow('数字跳数');

    expect(parseEnv({ ...BASE_ENV, API_TRUST_PROXY: 'false' }).api.trustProxy).toBe(false);
    expect(
      parseEnv({ ...BASE_ENV, API_TRUST_PROXY: 'loopback, 10.0.0.0/8' }).api.trustProxy,
    ).toEqual(['loopback', '10.0.0.0/8']);
  });

  it('生产环境禁止 JWT_SECRET 回退 NUXT_APP_SECRET 且默认清空 CORS 白名单', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: BASE_ENV.DATABASE_URL,
        NUXT_APP_SECRET: 'fallback-secret-must-be-at-least-32-characters',
      }),
    ).toThrow('JWT_SECRET');

    const devFallback = parseEnv({
      NODE_ENV: 'development',
      DATABASE_URL: BASE_ENV.DATABASE_URL,
      NUXT_APP_SECRET: 'fallback-secret-must-be-at-least-32-characters',
    });
    expect(devFallback.auth.jwtSecret).toBe('fallback-secret-must-be-at-least-32-characters');

    const prodConfig = parseEnv({
      ...BASE_ENV,
      NODE_ENV: 'production',
      DOCS_ENABLED: 'true',
      CLEANUP_CRON_ENABLED: 'true',
    });
    expect(prodConfig.isProduction).toBe(true);
    expect(prodConfig.cors.allowedOrigins).toEqual([]);
    expect(prodConfig.docs.enabled).toBe(true);
    expect(prodConfig.cleanup.cronEnabled).toBe(true);
  });

  it('支持 COS 环境变量与现有 NUXT_STORAGE_COS_* 回退', () => {
    const config = parseEnv({
      ...BASE_ENV,
      NUXT_STORAGE_COS_BUCKET: 'legacy-bucket',
      NUXT_STORAGE_COS_REGION: 'ap-guangzhou',
      NUXT_STORAGE_COS_URL: 'https://cdn.example.com/',
      COS_BUCKET: 'override-bucket',
    });

    expect(config.cos.bucket).toBe('override-bucket');
    expect(config.cos.region).toBe('ap-guangzhou');
    expect(config.cos.url).toBe('https://cdn.example.com');
  });

  it('resolveLocalEnvCandidates 在源码与 tsdown 产物路径下均解析为 apps/api/.env 与仓库根 .env，绝不向上越界', () => {
    const apiRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
    const repoRoot = resolve(apiRoot, '../..');
    const expected = [join(apiRoot, '.env'), join(repoRoot, '.env')];

    const fromSource = resolveLocalEnvCandidates(
      pathToFileURL(join(apiRoot, 'src/infra/config/env.schema.ts')).href,
    );
    const fromBundle = resolveLocalEnvCandidates(
      pathToFileURL(join(apiRoot, 'dist/main.mjs')).href,
    );

    expect(fromSource).toEqual(expected);
    expect(fromBundle).toEqual(expected);
  });
});
