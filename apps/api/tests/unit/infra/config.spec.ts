import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { formatCliHelp, parseCliArgs } from '#infra/config/cli-args.ts';
import { loadLocalEnv, resolveLocalEnvCandidates } from '#infra/config/env-loader.ts';
import { parseEnv } from '#infra/config/env.schema.ts';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test',
  JWT_SECRET: 'test-jwt-secret-must-be-at-least-32-characters-long',
};

describe('parseEnv', () => {
  it('解析默认配置并生成深层只读配置对象', () => {
    const config = parseEnv(BASE_ENV);

    expect(config.nodeEnv).toBe('development');
    expect(config.isProduction).toBe(false);
    expect(config.api).toEqual({
      host: '127.0.0.1',
      port: 3001,
      publicUrl: undefined,
      trustProxy: 'loopback',
    });
    expect(config.auth).toEqual({
      jwtSecret: BASE_ENV.JWT_SECRET,
      refreshCookieDomain: undefined,
      refreshCookieSecure: 'auto',
    });
    expect(config.log).toEqual({ level: 'info', format: 'auto' });
    expect(config.docs.enabled).toBe(true);
    expect(config.cron.enabled).toBe(false);
    expect(config.cors).toEqual({
      mainAllowedOrigins: ['http://localhost:3000'],
      adminAllowedOrigins: ['http://localhost:5173'],
      usedLegacyCorsFallback: false,
    });

    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.api)).toBe(true);
    expect(Object.isFrozen(config.auth)).toBe(true);
    expect(Object.isFrozen(config.cors.mainAllowedOrigins)).toBe(true);
    expect(Object.isFrozen(config.cors.adminAllowedOrigins)).toBe(true);
    expect(Object.isFrozen(config.log)).toBe(true);
    expect(Object.isFrozen(config.cron)).toBe(true);
  });

  it('拒绝 API_TRUST_PROXY 传入数字跳数，接受网段列表与布尔开关', () => {
    expect(() => parseEnv({ ...BASE_ENV, API_TRUST_PROXY: '1' })).toThrow('数字跳数');
    expect(() => parseEnv({ ...BASE_ENV, API_TRUST_PROXY: 'loopback, 2' })).toThrow('数字跳数');

    expect(parseEnv({ ...BASE_ENV, API_TRUST_PROXY: 'false' }).api.trustProxy).toBe(false);
    expect(parseEnv({ ...BASE_ENV, API_TRUST_PROXY: 'true' }).api.trustProxy).toBe(true);

    const listProxy = parseEnv({ ...BASE_ENV, API_TRUST_PROXY: 'loopback, 10.0.0.0/8' }).api
      .trustProxy;
    expect(listProxy).toEqual(['loopback', '10.0.0.0/8']);
    expect(Object.isFrozen(listProxy)).toBe(true);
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

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        NODE_ENV: 'production',
      }),
    ).toThrow('REDIS_URL');

    const prodDefaultConfig = parseEnv({
      ...BASE_ENV,
      NODE_ENV: 'production',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });
    expect(prodDefaultConfig.isProduction).toBe(true);
    expect(prodDefaultConfig.cors).toEqual({
      mainAllowedOrigins: [],
      adminAllowedOrigins: [],
      usedLegacyCorsFallback: false,
    });
    expect(prodDefaultConfig.docs.enabled).toBe(false);

    const testDefaultConfig = parseEnv({
      ...BASE_ENV,
      NODE_ENV: 'test',
    });
    expect(testDefaultConfig.docs.enabled).toBe(false);

    const prodConfig = parseEnv({
      ...BASE_ENV,
      NODE_ENV: 'production',
      DOCS_ENABLED: 'true',
      CRON_ENABLED: 'true',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });
    expect(prodConfig.isProduction).toBe(true);
    expect(prodConfig.cors).toEqual({
      mainAllowedOrigins: [],
      adminAllowedOrigins: [],
      usedLegacyCorsFallback: false,
    });
    expect(prodConfig.docs.enabled).toBe(true);
    expect(prodConfig.cron.enabled).toBe(true);
    expect(prodConfig.redis).toEqual({
      url: 'redis://127.0.0.1:6379',
      keyPrefix: 'moelian',
    });
  });

  it('仅识别 CRON_ENABLED（不再回退旧 CLEANUP_CRON_ENABLED），且校验布尔、日志级别与日志格式', () => {
    expect(parseEnv({ ...BASE_ENV, CLEANUP_CRON_ENABLED: 'true' }).cron.enabled).toBe(false);
    expect(parseEnv({ ...BASE_ENV, CRON_ENABLED: 'true' }).cron.enabled).toBe(true);
    expect(parseEnv({ ...BASE_ENV, CRON_ENABLED: 'false' }).cron.enabled).toBe(false);

    expect(parseEnv({ ...BASE_ENV, DOCS_ENABLED: 'YES', CRON_ENABLED: '0' })).toMatchObject({
      docs: { enabled: true },
      cron: { enabled: false },
    });
    expect(parseEnv({ ...BASE_ENV, DOCS_ENABLED: '' }).docs.enabled).toBe(false);
    expect(parseEnv({ ...BASE_ENV, DOCS_ENABLED: 'false' }).docs.enabled).toBe(false);
    expect(() => parseEnv({ ...BASE_ENV, DOCS_ENABLED: 'maybe' })).toThrow('布尔环境变量值无效');

    expect(parseEnv({ ...BASE_ENV, LOG_LEVEL: ' DEBUG ' }).log.level).toBe('debug');
    expect(parseEnv({ ...BASE_ENV, LOG_LEVEL: '   ' }).log.level).toBe('info');
    expect(() => parseEnv({ ...BASE_ENV, LOG_LEVEL: 'trace' })).toThrow('LOG_LEVEL 必须为');

    expect(parseEnv({ ...BASE_ENV, LOG_FORMAT: ' PRETTY ' }).log.format).toBe('pretty');
    expect(parseEnv({ ...BASE_ENV, LOG_FORMAT: '   ' }).log.format).toBe('auto');
    expect(() => parseEnv({ ...BASE_ENV, LOG_FORMAT: 'yaml' })).toThrow('LOG_FORMAT 必须为');
  });

  it('支持 COS 环境变量与现有 NUXT_STORAGE_COS_* 回退，并规范化 Cookie 域名', () => {
    const config = parseEnv({
      ...BASE_ENV,
      AUTH_COOKIE_DOMAIN: '  .example.com  ',
      NUXT_STORAGE_COS_BUCKET: 'legacy-bucket',
      NUXT_STORAGE_COS_REGION: 'ap-guangzhou',
      NUXT_STORAGE_COS_URL: 'https://cdn.example.com/',
      COS_BUCKET: 'override-bucket',
    });

    expect(config.auth.refreshCookieDomain).toBe('.example.com');
    expect(config.cos.bucket).toBe('override-bucket');
    expect(config.cos.region).toBe('ap-guangzhou');
    expect(config.cos.url).toBe('https://cdn.example.com');
    expect(parseEnv({ ...BASE_ENV, AUTH_COOKIE_DOMAIN: '   ' }).auth.refreshCookieDomain).toBe(
      undefined,
    );
  });

  it('支持 STORAGE_DRIVER（默认 cos、开发态允许 local、生产环境拒绝 local）及本地路径配置', () => {
    const defaultConfig = parseEnv(BASE_ENV);
    expect(defaultConfig.storage.driver).toBe('cos');
    expect(defaultConfig.storage.localPublicBaseUrl).toBe('http://localhost:3001');
    expect(Object.isFrozen(defaultConfig.storage)).toBe(true);

    const localConfig = parseEnv({
      ...BASE_ENV,
      STORAGE_DRIVER: ' LOCAL ',
      LOCAL_STORAGE_DIR: '/tmp/moelian-local-test',
      LOCAL_STORAGE_PUBLIC_BASE_URL: 'https://api.moelian.orb.local/',
    });
    expect(localConfig.storage).toEqual({
      driver: 'local',
      localDir: '/tmp/moelian-local-test',
      localPublicBaseUrl: 'https://api.moelian.orb.local',
    });

    const derivedFromPublicUrl = parseEnv({
      ...BASE_ENV,
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: '.local/custom-storage',
      API_PUBLIC_URL: 'https://api.moelian.orb.local/',
    });
    expect(derivedFromPublicUrl.storage.localPublicBaseUrl).toBe('https://api.moelian.orb.local');
    expect(derivedFromPublicUrl.storage.localDir.endsWith('/.local/custom-storage')).toBe(true);
    expect(derivedFromPublicUrl.storage.localDir.includes('/apps/api/')).toBe(false);

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        NODE_ENV: 'production',
        REDIS_URL: 'redis://127.0.0.1:6379',
        STORAGE_DRIVER: 'local',
      }),
    ).toThrow('生产环境禁止启用 STORAGE_DRIVER=local');

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        STORAGE_DRIVER: 's3',
      }),
    ).toThrow('STORAGE_DRIVER 必须为');
  });

  it('支持 AUTH_COOKIE_SECURE（生产强制 true 并拒绝 false）与 API_PUBLIC_URL 规范化', () => {
    expect(parseEnv({ ...BASE_ENV, AUTH_COOKIE_SECURE: 'true' }).auth.refreshCookieSecure).toBe(
      'true',
    );
    expect(parseEnv({ ...BASE_ENV, AUTH_COOKIE_SECURE: 'false' }).auth.refreshCookieSecure).toBe(
      'false',
    );
    expect(
      parseEnv({
        ...BASE_ENV,
        NODE_ENV: 'production',
        REDIS_URL: 'redis://127.0.0.1:6379',
      }).auth.refreshCookieSecure,
    ).toBe('true');
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        NODE_ENV: 'production',
        REDIS_URL: 'redis://127.0.0.1:6379',
        AUTH_COOKIE_SECURE: 'false',
      }),
    ).toThrow('生产环境禁止设置 AUTH_COOKIE_SECURE=false');
    expect(() => parseEnv({ ...BASE_ENV, AUTH_COOKIE_SECURE: 'invalid' })).toThrow(
      'AUTH_COOKIE_SECURE 必须为',
    );

    expect(
      parseEnv({ ...BASE_ENV, API_PUBLIC_URL: 'https://api.moelian.orb.local///' }).api.publicUrl,
    ).toBe('https://api.moelian.orb.local');
    expect(parseEnv({ ...BASE_ENV, API_PUBLIC_URL: '   ' }).api.publicUrl).toBeUndefined();
  });

  it('按 MAIN_ALLOWED_ORIGINS / ADMIN_ALLOWED_ORIGINS 独立解析，并保留旧 CORS_ALLOWED_ORIGINS 过渡回退', () => {
    const split = parseEnv({
      ...BASE_ENV,
      MAIN_ALLOWED_ORIGINS: 'https://moelian.cn/, https://www.moelian.cn',
      ADMIN_ALLOWED_ORIGINS: 'https://admin.moelian.cn/',
      CORS_ALLOWED_ORIGINS: 'https://legacy.example.com',
    });
    expect(split.cors).toEqual({
      mainAllowedOrigins: ['https://moelian.cn', 'https://www.moelian.cn'],
      adminAllowedOrigins: ['https://admin.moelian.cn'],
      usedLegacyCorsFallback: false,
    });

    const fallback = parseEnv({
      ...BASE_ENV,
      CORS_ALLOWED_ORIGINS: 'https://legacy-a.example.com, https://legacy-b.example.com/',
    });
    expect(fallback.cors).toEqual({
      mainAllowedOrigins: ['https://legacy-a.example.com', 'https://legacy-b.example.com'],
      adminAllowedOrigins: ['https://legacy-a.example.com', 'https://legacy-b.example.com'],
      usedLegacyCorsFallback: true,
    });

    const explicitEmpty = parseEnv({
      ...BASE_ENV,
      MAIN_ALLOWED_ORIGINS: '',
      ADMIN_ALLOWED_ORIGINS: 'https://admin.moelian.cn',
      CORS_ALLOWED_ORIGINS: 'https://legacy.example.com',
    });
    expect(explicitEmpty.cors).toEqual({
      mainAllowedOrigins: [],
      adminAllowedOrigins: ['https://admin.moelian.cn'],
      usedLegacyCorsFallback: false,
    });
  });

  it('支持 MAIL_DRIVER 与 SMTP_SECURE（默认 disabled、端口与 TLS 自动派生、生产禁 file、smtp 校验必填项）', () => {
    const defaultConfig = parseEnv(BASE_ENV);
    expect(defaultConfig.mail.driver).toBe('disabled');
    expect(defaultConfig.mail.port).toBe(465);
    expect(defaultConfig.mail.secure).toBe(true);
    expect(defaultConfig.mail.requireTls).toBe(false);
    expect(defaultConfig.mail.directory.endsWith(join('.local', 'mail'))).toBe(true);
    expect(Object.isFrozen(defaultConfig.mail)).toBe(true);

    const blankPort = parseEnv({
      ...BASE_ENV,
      MAIL_DRIVER: ' FILE ',
      SMTP_PORT: '   ',
    });
    expect(blankPort.mail.driver).toBe('file');
    expect(blankPort.mail.port).toBe(465);

    const smtpConfig = parseEnv({
      ...BASE_ENV,
      NODE_ENV: 'production',
      REDIS_URL: 'redis://127.0.0.1:6379',
      MAIL_DRIVER: 'smtp',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '587',
      SMTP_USER: 'noreply@moelian.cn',
      SMTP_PASSWORD: 'app-password',
      MAIL_FROM: 'Moelian <noreply@moelian.cn>',
    });
    expect(smtpConfig.mail).toMatchObject({
      driver: 'smtp',
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      requireTls: true,
      user: 'noreply@moelian.cn',
      password: 'app-password',
      from: 'Moelian <noreply@moelian.cn>',
    });

    const customImplicitTls = parseEnv({
      ...BASE_ENV,
      SMTP_PORT: '2465',
      SMTP_SECURE: ' TRUE ',
    });
    expect(customImplicitTls.mail).toMatchObject({
      port: 2465,
      secure: true,
      requireTls: false,
    });

    const devPlainRelay = parseEnv({
      ...BASE_ENV,
      SMTP_PORT: '1025',
    });
    expect(devPlainRelay.mail).toMatchObject({
      port: 1025,
      secure: false,
      requireTls: false,
    });

    const prodCustomPort = parseEnv({
      ...BASE_ENV,
      NODE_ENV: 'production',
      REDIS_URL: 'redis://127.0.0.1:6379',
      SMTP_PORT: '1025',
    });
    expect(prodCustomPort.mail).toMatchObject({
      port: 1025,
      secure: false,
      requireTls: true,
    });

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        NODE_ENV: 'production',
        REDIS_URL: 'redis://127.0.0.1:6379',
        MAIL_DRIVER: 'file',
      }),
    ).toThrow('生产环境禁止启用 MAIL_DRIVER=file');

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        MAIL_DRIVER: 'smtp',
        SMTP_HOST: 'smtp.example.com',
      }),
    ).toThrow('启用 MAIL_DRIVER=smtp 必须配置');

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        MAIL_DRIVER: 'invalid',
      }),
    ).toThrow('MAIL_DRIVER 必须为');

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        SMTP_SECURE: 'invalid',
      }),
    ).toThrow('SMTP_SECURE 必须为');
  });
});

describe('env-loader & AppConfigModule', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('resolveLocalEnvCandidates 在源码与 tsdown 产物路径下均解析为 apps/api/.env 与仓库根 .env，绝不向上越界', () => {
    const apiRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
    const repoRoot = resolve(apiRoot, '../..');
    const expected = [join(apiRoot, '.env'), join(repoRoot, '.env')];

    const fromSource = resolveLocalEnvCandidates(
      pathToFileURL(join(apiRoot, 'src/infra/config/env-loader.ts')).href,
    );
    const fromBundle = resolveLocalEnvCandidates(
      pathToFileURL(join(apiRoot, 'dist/main.mjs')).href,
    );

    expect(fromSource).toEqual(expected);
    expect(fromBundle).toEqual(expected);
  });

  it('loadLocalEnv 在测试环境或显式跳过标志下不触发文件加载', () => {
    const loadSpy = vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {});

    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MOELIAN_SKIP_DOTENV', '');
    loadLocalEnv();
    expect(loadSpy).not.toHaveBeenCalled();

    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('MOELIAN_SKIP_DOTENV', 'true');
    loadLocalEnv();
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('AppConfigModule.forRoot({ config }) 直接复用已解析实例，不再加载本地 .env', async () => {
    const loadSpy = vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {});
    const preParsed = parseEnv({ ...BASE_ENV, LOG_LEVEL: 'warn' });

    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule.forRoot({ config: preParsed })],
    }).compile();

    const service = moduleRef.get(AppConfigService);
    expect(service.value).toBe(preParsed);
    expect(service.log.level).toBe('warn');
    expect(service.cron.enabled).toBe(false);
    expect(service.cdn.enabled).toBe(false);
    expect(loadSpy).not.toHaveBeenCalled();

    await moduleRef.close();
  });

  it('校验 CDN_ENABLED 与签名参数：默认关闭、COS 开启缺参即抛错、local 开发态免配放行', () => {
    const defaultCfg = parseEnv(BASE_ENV);
    expect(defaultCfg.cdn).toEqual({
      enabled: false,
      urlPrefix: '',
      authKey: '',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });
    expect(Object.isFrozen(defaultCfg.cdn)).toBe(true);

    const enabledCfg = parseEnv({
      ...BASE_ENV,
      CDN_ENABLED: 'true',
      CDN_URL_PREFIX: 'https://storage.moelian.longlian.online/',
      CDN_AUTH_KEY: 'secret-key',
      CDN_AUTH_TTL_SECONDS: '7200',
      CDN_URL_REUSE_PERCENT: '40',
    });
    expect(enabledCfg.cdn).toEqual({
      enabled: true,
      urlPrefix: 'https://storage.moelian.longlian.online',
      authKey: 'secret-key',
      authTtlSeconds: 7200,
      urlReusePercent: 40,
    });

    expect(() => parseEnv({ ...BASE_ENV, CDN_ENABLED: 'true', CDN_AUTH_KEY: 'secret' })).toThrow(
      'CDN_URL_PREFIX',
    );
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        CDN_ENABLED: 'true',
        CDN_URL_PREFIX: 'https://storage.moelian.longlian.online?foo=1',
        CDN_AUTH_KEY: 'secret',
      }),
    ).toThrow('CDN_URL_PREFIX');
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        CDN_ENABLED: 'true',
        CDN_URL_PREFIX: 'https://storage.moelian.longlian.online',
      }),
    ).toThrow('CDN_AUTH_KEY');
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        CDN_ENABLED: 'true',
        CDN_URL_PREFIX: 'https://storage.moelian.longlian.online',
        CDN_AUTH_KEY: 'secret',
        CDN_AUTH_TTL_SECONDS: '1',
      }),
    ).toThrow('CDN_AUTH_TTL_SECONDS');
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        CDN_ENABLED: 'true',
        CDN_URL_PREFIX: 'https://storage.moelian.longlian.online',
        CDN_AUTH_KEY: 'secret',
        CDN_URL_REUSE_PERCENT: '100',
      }),
    ).toThrow('CDN_URL_REUSE_PERCENT');
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        CDN_ENABLED: 'true',
        CDN_URL_PREFIX: 'https://storage.moelian.longlian.online',
        CDN_AUTH_KEY: 'secret',
        CDN_AUTH_TTL_SECONDS: '10',
        CDN_URL_REUSE_PERCENT: '5',
      }),
    ).toThrow('复用窗口');

    const localBypass = parseEnv({
      ...BASE_ENV,
      STORAGE_DRIVER: 'local',
      CDN_ENABLED: 'true',
    });
    expect(localBypass.cdn.enabled).toBe(true);
  });
});

describe('parseCliArgs', () => {
  it('解析常用开发覆盖开关，并兼容前导 -- 分隔符', () => {
    const parsed = parseCliArgs([
      '--',
      '--no-docs',
      '--verbose',
      '--json-logs',
      '--cron',
      '-p',
      '3005',
      '--host',
      '0.0.0.0',
    ]);

    expect(parsed.help).toBe(false);
    expect(parsed.envOverrides).toEqual({
      DOCS_ENABLED: 'false',
      LOG_LEVEL: 'debug',
      LOG_FORMAT: 'json',
      CRON_ENABLED: 'true',
      API_PORT: '3005',
      API_HOST: '0.0.0.0',
    });
  });

  it('未传选项时保持空覆盖，支持 --docs / --no-json-logs / --help 并拒绝未知参数', () => {
    expect(parseCliArgs([])).toEqual({ help: false, envOverrides: {} });
    expect(parseCliArgs(['--docs', '--no-json-logs', '--no-cron'])).toEqual({
      help: false,
      envOverrides: {
        DOCS_ENABLED: 'true',
        LOG_FORMAT: 'pretty',
        CRON_ENABLED: 'false',
      },
    });
    expect(parseCliArgs(['--help']).help).toBe(true);
    expect(formatCliHelp()).toContain('--no-docs');
    expect(() => parseCliArgs(['--unknown-flag'])).toThrow('Unknown option');
  });
});
