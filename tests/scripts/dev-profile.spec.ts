import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_LOCAL_JWT_SECRET,
  discoverEnvFiles,
  isComposeManagedPostgresUrl,
  isComposeManagedRedisUrl,
  isManagedChildEnvKey,
  isRemoteHttpUrl,
  normalizeDevArgv,
  ORBSTACK_DOMAINS,
  resolveDevProfile,
  resolveEnvFileName,
  resolveTargetPlan,
} from '../../scripts/dev/profile.mts';
import { parseDevPromptState } from '../../scripts/dev/state.mts';
import { parseDotEnvText } from '../../scripts/local-env.mts';

const REPO_ROOT = '/repo';

const BASE_CLI_OPTIONS = {
  api: false,
  admin: false,
  main: false,
  all: false,
  env: 'mock',
  reset: false,
  noGateway: false,
  verbose: false,
};

const VALID_REMOTE_FULL_ENV = {
  DATABASE_URL: 'postgresql://u:p@pre-db.example.com:5432/moelian?schema=public',
  REDIS_URL: 'redis://:secret@pre-redis.example.com:6379',
  JWT_SECRET: 'pre-jwt-secret-must-be-at-least-32-characters-long',
  STORAGE_DRIVER: 'cos',
  COS_SECRET_ID: 'pre-id',
  COS_SECRET_KEY: 'pre-key',
  COS_BUCKET: 'moelian-pre-123456',
  COS_REGION: 'ap-guangzhou',
  COS_URL: 'https://pre.cos.ap-guangzhou.myqcloud.com',
  COS_DOMAIN: 'pre-cdn.example.com',
  VITE_API_BASE_URL: 'https://pre-api.example.com/',
  NUXT_PUBLIC_API_BASE_URL: 'https://pre-api.example.com/',
};

describe('discoverEnvFiles & resolveEnvFileName', () => {
  const tempDirs: Array<string> = [];

  afterEach(async () => {
    const dirs = tempDirs.splice(0);
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('自动发现 .env 与全部 .env.<name>.local，跳过模板、保留名、.env.local 与显式忽略文件', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moelian-env-discover-'));
    tempDirs.push(dir);

    await Promise.all([
      writeFile(
        join(dir, '.env'),
        'DATABASE_URL="postgresql://moelian:moelian@127.0.0.1:55432/moelian"\n',
      ),
      writeFile(join(dir, '.env.example'), 'DATABASE_URL="example"\n'),
      writeFile(join(dir, '.env.sit.example'), 'DATABASE_URL="example"\n'),
      writeFile(join(dir, '.env.local'), 'API_PORT=3009\n'),
      writeFile(join(dir, '.env.mock.local'), 'API_PORT=3009\n'),
      writeFile(join(dir, '.env.env.local'), 'API_PORT=3009\n'),
      writeFile(
        join(dir, '.env.uat.local'),
        'NUXT_PUBLIC_API_BASE_URL="https://uat-api.example.com"\n',
      ),
      writeFile(
        join(dir, '.env.pre.local'),
        'DATABASE_URL="postgresql://u:p@pre-db.example.com:5432/moelian"\n',
      ),
      writeFile(
        join(dir, '.env.migration.local'),
        'MOELIAN_DEV_IGNORE=true\nDATABASE_URL="postgresql://u:p@mig:5432/m"\n',
      ),
    ]);

    const discovered = discoverEnvFiles(dir);
    expect(discovered.map((item) => ({ name: item.name, fileName: item.fileName }))).toEqual([
      { name: 'env', fileName: '.env' },
      { name: 'pre', fileName: '.env.pre.local' },
      { name: 'uat', fileName: '.env.uat.local' },
    ]);

    expect(resolveEnvFileName('mock')).toBeNull();
    expect(resolveEnvFileName('env')).toBe('.env');
    expect(resolveEnvFileName('pre')).toBe('.env.pre.local');
    expect(resolveEnvFileName('uat-cn')).toBe('.env.uat-cn.local');
  });
});

describe('normalizeDevArgv & parseDotEnvText & parseDevPromptState', () => {
  it('归一化正交应用与任意环境参数，拒绝旧版耦合参数与未知选项', () => {
    expect(normalizeDevArgv(['--api', '--admin', '-e', 'env'])).toEqual([
      '--api',
      '--admin',
      '--env=env',
    ]);
    expect(normalizeDevArgv(['--main', '--env', 'uat', '-v'])).toEqual([
      '--main',
      '--env=uat',
      '--verbose',
    ]);
    expect(normalizeDevArgv(['--all', '-e=pre', '--no-gateway'])).toEqual([
      '--all',
      '--env=pre',
      '--skip-gateway',
    ]);
    expect(normalizeDevArgv(['doctor'])).toEqual(['doctor']);
    expect(normalizeDevArgv(['down'])).toEqual(['down']);

    expect(() => normalizeDevArgv(['--admin', '--no-api'])).toThrow('was removed');
    expect(() => normalizeDevArgv(['--admin', '--api', 'sit'])).toThrow('was removed');
    expect(() => normalizeDevArgv(['--admin', '--api=sit'])).toThrow('was removed');
    expect(() => normalizeDevArgv(['--unknown-flag'])).toThrow('Unknown option');
    expect(() => normalizeDevArgv(['--env'])).toThrow('Missing value for --env');
    expect(() => normalizeDevArgv(['-e'])).toThrow('Missing value for --env');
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

  it('安全解析交互记忆状态，支持任意合法环境名并对非法数据回退默认', () => {
    expect(parseDevPromptState(null)).toEqual({ apps: ['api', 'admin'], env: 'mock' });
    expect(parseDevPromptState({ apps: ['main', 'api', 'invalid'], env: 'pre' })).toEqual({
      apps: ['api', 'main'],
      env: 'pre',
    });
    expect(parseDevPromptState({ apps: [], env: '../evil' })).toEqual({
      apps: ['api', 'admin'],
      env: 'mock',
    });
  });
});

describe('URL 与受管环境变量判定辅助函数', () => {
  it('准确识别 compose 托管的本地 PG 与 Redis、远端 HTTP 地址与受管环境前缀', () => {
    expect(
      isComposeManagedPostgresUrl(
        'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
      ),
    ).toBe(true);
    expect(
      isComposeManagedPostgresUrl('postgresql://moelian:moelian@localhost:55439/moelian', 55_439),
    ).toBe(true);
    expect(isComposeManagedPostgresUrl('postgresql://me:pw@127.0.0.1:5432/moelian')).toBe(false);
    expect(
      isComposeManagedPostgresUrl(
        'postgresql://moelian:moelian@127.0.0.1:55432/moelian?host=sit-db.example.com',
      ),
    ).toBe(false);

    expect(isComposeManagedRedisUrl('redis://127.0.0.1:56379')).toBe(true);
    expect(isComposeManagedRedisUrl('redis://localhost:56380', 56_380)).toBe(true);
    expect(isComposeManagedRedisUrl('redis://127.0.0.1:6379')).toBe(false);
    expect(isComposeManagedRedisUrl('redis://pre-redis.example.com:56379')).toBe(false);

    expect(isRemoteHttpUrl('https://pre-api.example.com')).toBe(true);
    expect(isRemoteHttpUrl('http://localhost:3001')).toBe(false);
    expect(isRemoteHttpUrl('http://127.0.0.1:3001')).toBe(false);
    expect(isRemoteHttpUrl('https://api.moelian.orb.local')).toBe(false);

    expect(isManagedChildEnvKey('DATABASE_URL')).toBe(true);
    expect(isManagedChildEnvKey('MAIN_ALLOWED_ORIGINS')).toBe(true);
    expect(isManagedChildEnvKey('ADMIN_ALLOWED_ORIGINS')).toBe(true);
    expect(isManagedChildEnvKey('MAIL_DRIVER')).toBe(true);
    expect(isManagedChildEnvKey('SMTP_HOST')).toBe(true);
    expect(isManagedChildEnvKey('OTEL_TRACES_EXPORTER')).toBe(true);
    expect(isManagedChildEnvKey('VITE_API_BASE_URL')).toBe(true);
    expect(isManagedChildEnvKey('NUXT_PUBLIC_API_BASE_URL')).toBe(true);
    expect(isManagedChildEnvKey('PATH')).toBe(false);
    expect(isManagedChildEnvKey('HOME')).toBe(false);
  });
});

describe('resolveTargetPlan', () => {
  it('apps 与任意合法 env 名严格正交，拒绝路径穿越或非法环境名', () => {
    expect(resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true })).toEqual({
      apps: ['admin'],
      env: 'mock',
      reset: false,
      verbose: false,
    });

    expect(resolveTargetPlan({ ...BASE_CLI_OPTIONS, api: true, admin: true, env: 'PRE' })).toEqual({
      apps: ['api', 'admin'],
      env: 'pre',
      reset: false,
      verbose: false,
    });

    expect(resolveTargetPlan({ ...BASE_CLI_OPTIONS, all: true, env: 'uat-cn' })).toEqual({
      apps: ['api', 'admin', 'main'],
      env: 'uat-cn',
      reset: false,
      verbose: false,
    });

    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS })).toThrow('No app selected');
    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS, api: true, env: '../etc' })).toThrow(
      'Invalid --env value',
    );
    expect(() => resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true, reset: true })).toThrow(
      '--reset requires --api',
    );
  });
});

describe('resolveDevProfile', () => {
  it('mock 模式完全忽略外部 envFileVars，零配置派生 Docker PG、OrbStack 绿锁与本地存储', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, all: true });
    const profile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      orbstackHttpsEnabled: true,
      envFileVars: {
        STORAGE_DRIVER: 'cos',
        DATABASE_URL: 'postgresql://user:pass@remote-db.example.com:5432/moelian',
        OTEL_TRACES_EXPORTER: 'console',
      },
    });

    expect(profile.envSourceLabel).toContain('mock');
    expect(profile.useGateway).toBe(true);
    expect(profile.needsDockerPostgres).toBe(true);
    expect(profile.needsDockerRedis).toBe(false);
    expect(profile.canAutoMigrateAndSeed).toBe(true);
    expect(profile.isRemoteMode).toBe(false);
    expect(profile.databaseUrl).toBe(
      'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
    );
    expect(profile.mailDriver).toBe('file');
    expect(profile.localMailDir).toBe('/repo/.local/mail');
    expect(profile.apiEnv).toMatchObject({
      MOELIAN_SKIP_DOTENV: 'true',
      MOELIAN_DEV_ORCHESTRATED: 'true',
      JWT_SECRET: DEFAULT_LOCAL_JWT_SECRET,
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: '/repo/.local/storage',
      MAIL_DRIVER: 'file',
      MAIL_FILE_DIR: '/repo/.local/mail',
      MAIN_ALLOWED_ORIGINS: `${ORBSTACK_DOMAINS.main},http://localhost:3000`,
      ADMIN_ALLOWED_ORIGINS: `${ORBSTACK_DOMAINS.admin},http://localhost:5173`,
    });
    expect(profile.apiEnv.CORS_ALLOWED_ORIGINS).toBeUndefined();
    expect(profile.apiEnv.OTEL_TRACES_EXPORTER).toBeUndefined();
    expect(profile.adminEnv.VITE_DEV_ENV_BADGE).toBeUndefined();
    expect(profile.mainEnv).toEqual({
      PORT: '3000',
      HOST: '0.0.0.0',
      NUXT_PUBLIC_SITE_URL: ORBSTACK_DOMAINS.main,
      NUXT_PUBLIC_API_BASE_URL: ORBSTACK_DOMAINS.api,
      NUXT_API_INTERNAL_BASE_URL: 'http://127.0.0.1:3001',
      MAIN_DEV_HMR_CLIENT_PORT: '443',
    });
  });

  it('任意环境文件（.env 与 .env.<name>.local）遵循对称 SSOT 规则：全量透传、自动识别容器、不静默回退', () => {
    const envPlan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, all: true, env: 'env' });
    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan: envPlan,
        containerRuntime: 'orbstack',
        envFileVars: null,
      }),
    ).toThrow('Missing .env');

    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan: envPlan,
        containerRuntime: 'orbstack',
        envFileVars: { LOG_LEVEL: 'debug' },
      }),
    ).toThrow('Missing DATABASE_URL in .env');

    const localCosProfile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan: resolveTargetPlan({ ...BASE_CLI_OPTIONS, all: true, env: 'cos' }),
      containerRuntime: 'docker',
      envFileVars: {
        DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
        REDIS_URL: 'redis://127.0.0.1:56379',
        JWT_SECRET: 'custom-local-jwt-secret-must-be-at-least-32-chars',
        STORAGE_DRIVER: 'cos',
        COS_BUCKET: 'dev-cos-bucket',
        OTEL_TRACES_EXPORTER: 'console',
        CUSTOM_FEATURE_FLAG: 'enabled',
        MAIN_ALLOWED_ORIGINS: 'https://preview-main.example.com',
        ADMIN_ALLOWED_ORIGINS: 'https://preview-admin.example.com',
        CORS_ALLOWED_ORIGINS: 'https://legacy-preview.example.com',
        ADMIN_PORT: '5174',
        API_PORT: '3009',
        NUXT_PUBLIC_UMAMI_WEBSITE_ID: 'umami-123',
      },
    });

    expect(localCosProfile.envSourceLabel).toBe('.env.cos.local');
    expect(localCosProfile.needsDockerPostgres).toBe(true);
    expect(localCosProfile.needsDockerRedis).toBe(true);
    expect(localCosProfile.canAutoMigrateAndSeed).toBe(true);
    expect(localCosProfile.isRemoteMode).toBe(false);
    expect(localCosProfile.mailDriver).toBe('disabled');
    expect(localCosProfile.apiEnv).toMatchObject({
      REDIS_URL: 'redis://127.0.0.1:56379',
      STORAGE_DRIVER: 'cos',
      COS_BUCKET: 'dev-cos-bucket',
      OTEL_TRACES_EXPORTER: 'console',
      CUSTOM_FEATURE_FLAG: 'enabled',
    });
    expect(localCosProfile.apiEnv.MAIN_ALLOWED_ORIGINS).toBe(
      'https://preview-main.example.com,http://localhost:3000',
    );
    expect(localCosProfile.apiEnv.ADMIN_ALLOWED_ORIGINS).toBe(
      'https://preview-admin.example.com,http://localhost:5174',
    );
    expect(localCosProfile.apiEnv.CORS_ALLOWED_ORIGINS).toBeUndefined();
    expect(localCosProfile.mainEnv.MAIN_ALLOWED_ORIGINS).toBeUndefined();
    expect(localCosProfile.adminEnv.ADMIN_ALLOWED_ORIGINS).toBeUndefined();
    expect(localCosProfile.mainEnv.NUXT_PUBLIC_UMAMI_WEBSITE_ID).toBe('umami-123');
    expect(localCosProfile.mainEnv.DATABASE_URL).toBeUndefined();
    expect(localCosProfile.adminEnv.JWT_SECRET).toBeUndefined();

    const legacyCorsProfile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan: resolveTargetPlan({ ...BASE_CLI_OPTIONS, api: true, env: 'legacy' }),
      containerRuntime: 'docker',
      envFileVars: {
        DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
        JWT_SECRET: 'custom-local-jwt-secret-must-be-at-least-32-chars',
        CORS_ALLOWED_ORIGINS: 'https://preview.example.com',
      },
    });
    expect(legacyCorsProfile.apiEnv.MAIN_ALLOWED_ORIGINS).toBe(
      'https://preview.example.com,http://localhost:3000',
    );
    expect(legacyCorsProfile.apiEnv.ADMIN_ALLOWED_ORIGINS).toBe(
      'https://preview.example.com,http://localhost:5173',
    );
    expect(legacyCorsProfile.apiEnv.CORS_ALLOWED_ORIGINS).toBeUndefined();
  });

  it('任意命名环境（如 pre）含远端库时自动锁死迁移/重置、动态注入环境徽章并让前端接本地 API', () => {
    const plan = resolveTargetPlan({ ...BASE_CLI_OPTIONS, all: true, env: 'pre' });
    const profile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      envFileVars: VALID_REMOTE_FULL_ENV,
    });

    expect(profile.envSourceLabel).toBe('.env.pre.local');
    expect(profile.needsDockerPostgres).toBe(false);
    expect(profile.canAutoMigrateAndSeed).toBe(false);
    expect(profile.useGateway).toBe(true);
    expect(profile.isRemoteMode).toBe(true);
    expect(profile.apiEnv.REDIS_URL).toBe(VALID_REMOTE_FULL_ENV.REDIS_URL);
    expect(profile.adminEnv.VITE_API_BASE_URL).toBe(ORBSTACK_DOMAINS.api);
    expect(profile.adminEnv.VITE_DEV_ENV_BADGE).toBe('pre');
    expect(profile.mainEnv.NUXT_PUBLIC_API_BASE_URL).toBe(ORBSTACK_DOMAINS.api);
    expect(profile.mainEnv.MAIN_DEV_API_PROXY_TARGET).toBeUndefined();
    expect(profile.remoteSummary).toEqual({
      dbHost: 'pre-db.example.com:5432',
      cosBucket: 'moelian-pre-123456',
    });

    const resetPlan = resolveTargetPlan({
      ...BASE_CLI_OPTIONS,
      api: true,
      env: 'pre',
      reset: true,
    });
    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan: resetPlan,
        containerRuntime: 'none',
        envFileVars: VALID_REMOTE_FULL_ENV,
      }),
    ).toThrow('Refusing --reset on non-local database');
  });

  it('任意命名环境（如 uat）不选 --api 时免 Docker 与 DB 密钥，自动为 admin/main 挂同源 /api 代理', () => {
    const plan = resolveTargetPlan({
      ...BASE_CLI_OPTIONS,
      admin: true,
      main: true,
      env: 'uat',
    });

    expect(() =>
      resolveDevProfile({
        repoRoot: REPO_ROOT,
        plan,
        containerRuntime: 'none',
        envFileVars: {},
      }),
    ).toThrow('Missing VITE_API_BASE_URL in .env.uat.local');

    const profile = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan,
      containerRuntime: 'orbstack',
      envFileVars: {
        VITE_API_BASE_URL: 'https://uat-api.example.com/',
        NUXT_PUBLIC_API_BASE_URL: 'https://uat-api.example.com/',
        NUXT_PUBLIC_SITE_URL: 'https://uat.example.com/manga',
      },
    });
    expect(profile.envSourceLabel).toBe('.env.uat.local');
    expect(profile.useGateway).toBe(false);
    expect(profile.needsDockerPostgres).toBe(false);
    expect(profile.isRemoteMode).toBe(true);
    expect(profile.expectsExternalLocalApi).toBe(false);
    expect(profile.adminEnv.ADMIN_DEV_API_PROXY_TARGET).toBe('https://uat-api.example.com');
    expect(profile.adminEnv.VITE_API_BASE_URL).toBeUndefined();
    expect(profile.adminEnv.VITE_DEV_ENV_BADGE).toBe('uat');
    expect(profile.mainEnv.MAIN_DEV_API_PROXY_TARGET).toBe('https://uat-api.example.com');
    expect(profile.mainEnv.MAIN_DEV_API_PROXY_ORIGIN).toBe('https://uat.example.com');
    expect(profile.mainEnv.NUXT_PUBLIC_API_BASE_URL).toBe('/api');
    expect(profile.mainEnv.NUXT_API_INTERNAL_BASE_URL).toBe('https://uat-api.example.com');
  });

  it('不选 --api 且指向本机地址时标记期待外部本地 API，支持多终端拆开启动', () => {
    const mockAdmin = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan: resolveTargetPlan({ ...BASE_CLI_OPTIONS, admin: true }),
      containerRuntime: 'orbstack',
      orbstackHttpsEnabled: false,
    });
    expect(mockAdmin.expectsExternalLocalApi).toBe(true);
    expect(mockAdmin.adminEnv.ADMIN_DEV_API_PROXY_TARGET).toBe('http://127.0.0.1:3001');

    const envMain = resolveDevProfile({
      repoRoot: REPO_ROOT,
      plan: resolveTargetPlan({ ...BASE_CLI_OPTIONS, main: true, env: 'env' }),
      containerRuntime: 'docker',
      envFileVars: { NUXT_PUBLIC_API_BASE_URL: 'http://localhost:3001' },
    });
    expect(envMain.expectsExternalLocalApi).toBe(true);
    expect(envMain.isRemoteMode).toBe(false);
    expect(envMain.mainEnv.MAIN_DEV_API_PROXY_TARGET).toBeUndefined();
  });
});
