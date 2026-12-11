import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LOCAL_JWT_SECRET,
  normalizeDevArgv,
  ORBSTACK_DOMAINS,
  resolveDevProfile,
  resolveTargetPlan,
} from '../../scripts/dev/profile.mts';
import { parseDotEnvText } from '../../scripts/local-env.mts';

const REPO_ROOT = '/repo';

const BASE_CLI_OPTIONS = {
  admin: false,
  api: false,
  main: false,
  noApi: false,
  env: 'local',
  reset: false,
  noGateway: false,
  verbose: false,
};

const VALID_SIT_ENV = {
  DATABASE_URL: 'postgresql://sit_user:sit_pass@sit-db.example.com:5432/moelian?schema=public',
  JWT_SECRET: 'sit-jwt-secret-must-be-at-least-32-characters-long',
  COS_SECRET_ID: 'sit-id',
  COS_SECRET_KEY: 'sit-key',
  COS_BUCKET: 'moelian-sit-123456',
  COS_REGION: 'ap-guangzhou',
  COS_URL: 'https://sit.cos.ap-guangzhou.myqcloud.com',
  COS_DOMAIN: 'sit-cdn.example.com',
  SIT_API_URL: 'https://sit-api.example.com/',
};

describe('normalizeDevArgv & parseDotEnvText', () => {
  it('正确归一化 --api、--api sit、--no-api、--no-gateway 与子命令，拒绝未知选项', () => {
    expect(normalizeDevArgv(['--admin', '--env', 'sit'])).toEqual(['--admin', '--env=sit']);
    expect(normalizeDevArgv(['--api'])).toEqual(['--api-app']);
    expect(normalizeDevArgv(['--api', '--env', 'sit'])).toEqual(['--api-app', '--env=sit']);
    expect(normalizeDevArgv(['--admin', '--api', 'sit'])).toEqual(['--admin', '--api-target=sit']);
    expect(normalizeDevArgv(['--admin', '--api=sit', '--no-gateway'])).toEqual([
      '--admin',
      '--api-target=sit',
      '--skip-gateway',
    ]);
    expect(normalizeDevArgv(['--admin', '--no-api'])).toEqual(['--admin', '--skip-api']);
    expect(normalizeDevArgv(['doctor'])).toEqual(['doctor']);
    expect(normalizeDevArgv(['down'])).toEqual(['down']);

    expect(() => normalizeDevArgv(['--unknown-flag'])).toThrow('Unknown option');
    expect(() => normalizeDevArgv(['--env'])).toThrow('Missing value for --env');
    expect(() => normalizeDevArgv(['doctor', '--unknown'])).toThrow(
      'does not accept extra arguments',
    );
  });

  it('借助 Node 原生 parseEnv 解析注释、引号、export 与行尾注释', () => {
    const parsed = parseDotEnvText(`
      # comment
      DATABASE_URL="postgresql://u:p@127.0.0.1:5432/moelian"
      export API_PORT=3005 # inline comment
      SINGLE='hello world'
      PLAIN=foo
    `);
    expect(parsed).toEqual({
      DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/moelian',
      API_PORT: '3005',
      SINGLE: 'hello world',
      PLAIN: 'foo',
    });
  });
});

describe('resolveTargetPlan', () => {
  it('选择 --admin 时默认自动补齐本地 api，--no-api 与 --api sit 跳过本地 api', () => {
    expect(resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true })).toEqual({
      apps: ['api', 'admin'],
      apiMode: 'local',
      env: 'local',
      needsLocalDb: true,
      reset: false,
      verbose: false,
    });

    expect(resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, noApi: true })).toEqual({
      apps: ['admin'],
      apiMode: 'none',
      env: 'local',
      needsLocalDb: false,
      reset: false,
      verbose: false,
    });

    expect(resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, apiTarget: 'sit' })).toEqual({
      apps: ['admin'],
      apiMode: 'sit',
      env: 'local',
      needsLocalDb: false,
      reset: false,
      verbose: false,
    });

    expect(resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, env: 'sit' })).toEqual({
      apps: ['api', 'admin'],
      apiMode: 'local',
      env: 'sit',
      needsLocalDb: false,
      reset: false,
      verbose: false,
    });
  });

  it('安全防呆：拒绝 --env sit --reset、--api sit --reset、孤立 --api sit、--api 与 --no-api 冲突及无目标选项', () => {
    expect(() =>
      resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, env: 'sit', reset: true }),
    ).toThrow('Refusing --reset with --env sit');

    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS, env: 'sit', reset: true })).toThrow(
      'Refusing --reset with --env sit',
    );

    expect(() =>
      resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, apiTarget: 'sit', reset: true }),
    ).toThrow('Refusing --reset with --api sit');

    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS, apiTarget: 'sit' })).toThrow(
      '--api sit requires --admin or --main',
    );

    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS, api: true, noApi: true })).toThrow(
      'Conflicting options: --no-api cannot be combined with --api',
    );

    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS, reset: true })).toThrow(
      'No target specified',
    );

    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, env: 'prod' })).toThrow(
      'Invalid --env value',
    );
  });
});

describe('resolveDevProfile', () => {
  it('OrbStack 模式下派生绿锁 HTTPS 子域、0.0.0.0 监听、WSS HMR 与本地存储隔离环境变量', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true });
    const profile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      orbstackHttpsEnabled: true,
    });

    expect(profile.useGateway).toBe(true);
    expect(profile.needsDockerPostgres).toBe(true);
    expect(profile.databaseUrl).toBe(
      'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
    );
    expect(profile.urls).toEqual({
      admin: ORBSTACK_DOMAINS.admin,
      api: ORBSTACK_DOMAINS.api,
      docs: `${ORBSTACK_DOMAINS.api}/docs`,
      main: ORBSTACK_DOMAINS.main,
    });
    expect(profile.apiEnv).toMatchObject({
      MOELIAN_SKIP_DOTENV: 'true',
      API_HOST: '0.0.0.0',
      API_PORT: '3001',
      API_PUBLIC_URL: ORBSTACK_DOMAINS.api,
      API_TRUST_PROXY: 'loopback,linklocal,uniquelocal',
      AUTH_COOKIE_SECURE: 'auto',
      JWT_SECRET: DEFAULT_LOCAL_JWT_SECRET,
      MAIL_DRIVER: 'file',
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: resolve(REPO_ROOT, '.local', 'storage'),
    });
    expect(profile.adminEnv).toMatchObject({
      ADMIN_DEV_PORT: '5173',
      ADMIN_DEV_HOST: '0.0.0.0',
      ADMIN_DEV_HMR_CLIENT_PORT: '443',
      VITE_API_BASE_URL: ORBSTACK_DOMAINS.api,
      VITE_MAIN_SITE_URL: ORBSTACK_DOMAINS.main,
    });
    expect(profile.adminEnv.VITE_DEV_ENV_BADGE).toBeUndefined();
    expect(profile.mainEnv).toEqual({
      PORT: '3000',
      HOST: '0.0.0.0',
      NUXT_PUBLIC_SITE_URL: ORBSTACK_DOMAINS.main,
      NUXT_PUBLIC_API_BASE_URL: ORBSTACK_DOMAINS.api,
      NUXT_API_INTERNAL_BASE_URL: 'http://127.0.0.1:3001',
      MAIN_DEV_HMR_CLIENT_PORT: '443',
    });
    expect(profile.mainEnv.DATABASE_URL).toBeUndefined();
  });

  it('.env.local 覆盖 ADMIN_PORT 时完整透传 ADMIN_DEV_PORT、CORS 与预览地址', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true });
    const profile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'docker',
      localEnvOverrides: { ADMIN_PORT: '5174', API_PORT: '3009' },
    });

    expect(profile.ports.admin).toBe(5174);
    expect(profile.ports.api).toBe(3009);
    expect(profile.urls.admin).toBe('http://localhost:5174');
    expect(profile.adminEnv.ADMIN_DEV_PORT).toBe('5174');
    expect(profile.adminEnv.ADMIN_DEV_API_PROXY_TARGET).toBe('http://127.0.0.1:3009');
    expect(profile.apiEnv.CORS_ALLOWED_ORIGINS).toContain('http://localhost:5174');
  });

  it('开发编排只把 REDIS_URL 注入 API', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, main: true, admin: true });
    const redisUrl = 'redis://127.0.0.1:6379';
    const profile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'docker',
      localEnvOverrides: { REDIS_URL: redisUrl },
    });
    expect(profile.apiEnv.REDIS_URL).toBe(redisUrl);
    expect(profile.mainEnv.REDIS_URL).toBeUndefined();
    expect(profile.adminEnv.REDIS_URL).toBeUndefined();
  });

  it('OrbStack 关闭 network.https 或显式 --no-gateway 时优雅降级为 localhost 与 Vite /api 代理模式', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true });
    const disabledHttps = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      orbstackHttpsEnabled: false,
    });
    expect(disabledHttps.useGateway).toBe(false);
    expect(disabledHttps.urls.admin).toBe('http://localhost:5173');

    const profile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      noGateway: true,
    });

    expect(profile.useGateway).toBe(false);
    expect(profile.databaseUrl).toBe(
      'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
    );
    expect(profile.urls.admin).toBe('http://localhost:5173');
    expect(profile.urls.api).toBe('http://localhost:3001');
    expect(profile.apiEnv.API_HOST).toBe('127.0.0.1');
    expect(profile.apiEnv.API_PUBLIC_URL).toBeUndefined();
    expect(profile.adminEnv.VITE_API_BASE_URL).toBeUndefined();
    expect(profile.adminEnv.ADMIN_DEV_HMR_CLIENT_PORT).toBeUndefined();
    expect(profile.mainEnv).toEqual({
      PORT: '3000',
      HOST: '127.0.0.1',
      NUXT_PUBLIC_SITE_URL: 'http://localhost:3000',
      NUXT_PUBLIC_API_BASE_URL: 'http://localhost:3001',
      NUXT_API_INTERNAL_BASE_URL: 'http://127.0.0.1:3001',
    });
    expect(profile.mainEnv.MAIN_DEV_HMR_CLIENT_PORT).toBeUndefined();
    expect(profile.mainEnv.DATABASE_URL).toBeUndefined();
  });

  it('.env.local 覆盖本地 DATABASE_URL 时跳过 Docker PG，但拒绝在 --env local 填入远端地址', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true });
    const withLocalPg = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'none',
      localEnvOverrides: {
        DATABASE_URL: 'postgresql://me:pw@127.0.0.1:5432/moelian',
      },
    });
    expect(withLocalPg.needsDockerPostgres).toBe(false);
    expect(withLocalPg.usesExternalLocalDb).toBe(true);
    expect(withLocalPg.databaseUrl).toBe('postgresql://me:pw@127.0.0.1:5432/moelian');

    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan,
        containerRuntime: 'none',
        localEnvOverrides: {
          DATABASE_URL: 'postgresql://me:pw@sit-db.example.com:5432/moelian',
        },
      }),
    ).toThrow('non-local database');
  });

  it('--env sit 严格校验 .env.sit.local 缺项，通过后强制 COS 驱动并注入 SIT 徽章', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, env: 'sit' });

    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan,
        containerRuntime: 'orbstack',
        sitEnvVars: null,
      }),
    ).toThrow('.env.sit.local');

    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan,
        containerRuntime: 'orbstack',
        sitEnvVars: { DATABASE_URL: VALID_SIT_ENV.DATABASE_URL },
      }),
    ).toThrow('JWT_SECRET');

    const sitProfile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      sitEnvVars: VALID_SIT_ENV,
    });
    expect(sitProfile.needsDockerPostgres).toBe(false);
    expect(sitProfile.useGateway).toBe(true);
    expect(sitProfile.apiEnv.STORAGE_DRIVER).toBe('cos');
    expect(sitProfile.apiEnv.MAIL_DRIVER).toBe('disabled');
    expect(sitProfile.apiEnv.COS_BUCKET).toBe('moelian-sit-123456');
    expect(sitProfile.adminEnv.VITE_DEV_ENV_BADGE).toBe('sit');
    expect(sitProfile.sitSummary).toEqual({
      dbHost: 'sit-db.example.com:5432',
      cosBucket: 'moelian-sit-123456',
    });
  });

  it('--api sit 模式免 Docker 与网关，经 Vite /api 代理转发远端 SIT API 并注入 SIT 徽章', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, apiTarget: 'sit' });

    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan,
        containerRuntime: 'none',
        sitEnvVars: null,
      }),
    ).toThrow('SIT_API_URL');

    const frontendOnly = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      sitEnvVars: VALID_SIT_ENV,
    });
    expect(frontendOnly.useGateway).toBe(false);
    expect(frontendOnly.needsDockerPostgres).toBe(false);
    expect(frontendOnly.urls.api).toBe('https://sit-api.example.com');
    expect(frontendOnly.adminEnv.ADMIN_DEV_API_PROXY_TARGET).toBe('https://sit-api.example.com');
    expect(frontendOnly.adminEnv.VITE_API_BASE_URL).toBeUndefined();
    expect(frontendOnly.adminEnv.VITE_DEV_ENV_BADGE).toBe('sit');
    expect(frontendOnly.mainEnv).toEqual({
      PORT: '3000',
      HOST: '127.0.0.1',
      NUXT_PUBLIC_SITE_URL: 'http://localhost:3000',
      NUXT_PUBLIC_API_BASE_URL: 'https://sit-api.example.com',
      NUXT_API_INTERNAL_BASE_URL: 'https://sit-api.example.com',
    });
    expect(frontendOnly.mainEnv.DATABASE_URL).toBeUndefined();
  });
});
