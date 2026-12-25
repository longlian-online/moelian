import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { parseEnv } from '#infra/config/env.schema.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';

import { expectSignedCdnUrl, MD5_HEX_PATTERN } from '../../helpers/cdn-assertions.ts';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test',
  JWT_SECRET: 'test-jwt-secret-must-be-at-least-32-characters-long',
};

describe('CdnUrlSigner（EdgeOne Type D 路径令牌与无签名样式拼装原语）', () => {
  it('按 EdgeOne Type D 算法精确匹配参考向量，并正确编码路径前缀、空格、中文与感叹号', () => {
    const exactSigner = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://static.example.com',
      authKey: 'test-secret',
      authTtlSeconds: 100,
      urlReusePercent: 1,
    });
    expect(exactSigner.isEnabled).toBe(true);
    expect(exactSigner.sign('avatar/1.png', { nowEpochSec: 1_721_029_907 })).toBe(
      'https://static.example.com/avatar/1.png?token=81a97b30d25b4d66f2978240008a4430&t=1721029907',
    );

    const prefixedSigner = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://static.example.com/private/',
      authKey: 'test-secret',
      authTtlSeconds: 100,
      urlReusePercent: 1,
    });
    expect(prefixedSigner.sign('avatar/a b.png', { nowEpochSec: 1_721_029_907 })).toBe(
      'https://static.example.com/private/avatar/a%20b.png?token=fbcf558f94425fa0904705b197bf42a6&t=1721029907',
    );

    const cnSigned = exactSigner.sign('ExtractManga/作品 1/含!页.webp', {
      style: 'manga_thumb',
      nowEpochSec: 1_721_029_907,
    });
    const parsedCn = new URL(cnSigned);
    expect(parsedCn.pathname).toBe(
      '/ExtractManga/%E4%BD%9C%E5%93%81%201/%E5%90%AB%21%E9%A1%B5.webp!manga_thumb',
    );
    expect(parsedCn.searchParams.get('token')).toMatch(MD5_HEX_PATTERN);
    expect(parsedCn.searchParams.get('t')).toBe('1721029907');
  });

  it('按 4 小时 TTL 与 50% 复用窗口对时间戳向下分桶，并将样式后缀锁进签名路径', () => {
    const signer = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://storage.moelian.longlian.online/',
      authKey: 'moelian-test-key',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });

    const bucketStart = 1_766_592_000;
    const sameWindowA = signer.sign('Cover/019a.webp', {
      style: 'cover_sm',
      nowEpochSec: bucketStart,
    });
    const sameWindowB = signer.sign('Cover/019a.webp', {
      style: 'cover_sm',
      nowEpochSec: bucketStart + 7199,
    });
    const nextWindow = signer.sign('Cover/019a.webp', {
      style: 'cover_sm',
      nowEpochSec: bucketStart + 7200,
    });

    expect(sameWindowA).toBe(sameWindowB);
    expect(new URL(sameWindowA).searchParams.get('t')).toBe(String(bucketStart));
    expect(new URL(nextWindow).searchParams.get('t')).toBe(String(bucketStart + 7200));
    expect(nextWindow).not.toBe(sameWindowA);

    const rawUrl = signer.sign('Cover/019a.webp', { nowEpochSec: bucketStart });
    const rawToken = new URL(rawUrl).searchParams.get('token');
    const styleUrl = signer.sign('Cover/019a.webp', {
      style: 'cover_lg',
      nowEpochSec: bucketStart,
    });
    const parsedStyle = new URL(styleUrl);
    expect(parsedStyle.pathname).toBe('/Cover/019a.webp!cover_lg');
    expect(parsedStyle.searchParams.get('token')).toMatch(MD5_HEX_PATTERN);
    expect(parsedStyle.searchParams.get('token')).not.toBe(rawToken);
  });

  it('buildUnsignedStyleUrl 规范编码路径并拒绝非法对象键或非法样式名', () => {
    const signer = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://storage.moelian.longlian.online',
      authKey: 'moelian-test-key',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });

    expect(signer.buildUnsignedStyleUrl('Cover/019a.webp', 'cover_sm')).toBe(
      'https://storage.moelian.longlian.online/Cover/019a.webp!cover_sm',
    );
    expect(signer.buildUnsignedStyleUrl('Cover/含!封面.webp', 'cover_share')).toBe(
      'https://storage.moelian.longlian.online/Cover/%E5%90%AB%21%E5%B0%81%E9%9D%A2.webp!cover_share',
    );

    expect(() => signer.buildUnsignedStyleUrl('Cover/019a.webp', '')).toThrow('非法图片分发样式');
    expect(() => signer.buildUnsignedStyleUrl('Cover/019a.webp', 'cover_sm?x=1')).toThrow(
      '非法图片分发样式',
    );
    expect(() => signer.buildUnsignedStyleUrl('Cover/../secret.webp', 'cover_sm')).toThrow(
      '非法存储对象键',
    );
    expect(() => signer.buildUnsignedStyleUrl('Cover/a\\b.webp', 'cover_sm')).toThrow(
      '非法存储对象键',
    );
    expect(() => signer.buildUnsignedStyleUrl('Cover/a\0b.webp', 'cover_sm')).toThrow(
      '非法存储对象键',
    );
  });

  it('禁用状态或非法参数立即显式抛错，绝不静默回退', () => {
    const disabled = new CdnUrlSigner({
      enabled: false,
      urlPrefix: '',
      authKey: '',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });
    expect(disabled.isEnabled).toBe(false);
    expect(() => disabled.sign('Cover/a.webp')).toThrow('未启用');
    expect(() => disabled.buildUnsignedStyleUrl('Cover/a.webp', 'cover_share')).toThrow('未启用');

    const invalidConfigs: Array<{
      cfg: Omit<ConstructorParameters<typeof CdnUrlSigner>[0], 'enabled'>;
      expected: string;
    }> = [
      {
        cfg: { urlPrefix: '', authKey: 'k', authTtlSeconds: 14_400, urlReusePercent: 50 },
        expected: '绝对 HTTP(S) URL',
      },
      {
        cfg: {
          urlPrefix: 'https://cdn.example.com?a=1',
          authKey: 'k',
          authTtlSeconds: 14_400,
          urlReusePercent: 50,
        },
        expected: '绝对 HTTP(S) URL',
      },
      {
        cfg: {
          urlPrefix: 'https://cdn.example.com#frag',
          authKey: 'k',
          authTtlSeconds: 14_400,
          urlReusePercent: 50,
        },
        expected: '绝对 HTTP(S) URL',
      },
      {
        cfg: {
          urlPrefix: 'https://user:pass@cdn.example.com',
          authKey: 'k',
          authTtlSeconds: 14_400,
          urlReusePercent: 50,
        },
        expected: '绝对 HTTP(S) URL',
      },
      {
        cfg: {
          urlPrefix: 'ftp://cdn.example.com',
          authKey: 'k',
          authTtlSeconds: 14_400,
          urlReusePercent: 50,
        },
        expected: '绝对 HTTP(S) URL',
      },
      {
        cfg: {
          urlPrefix: 'https://cdn.example.com',
          authKey: '   ',
          authTtlSeconds: 14_400,
          urlReusePercent: 50,
        },
        expected: '鉴权密钥',
      },
      {
        cfg: {
          urlPrefix: 'https://cdn.example.com',
          authKey: 'k',
          authTtlSeconds: 1,
          urlReusePercent: 50,
        },
        expected: 'TTL',
      },
      {
        cfg: {
          urlPrefix: 'https://cdn.example.com',
          authKey: 'k',
          authTtlSeconds: 14_400,
          urlReusePercent: 0,
        },
        expected: '复用窗口比例',
      },
      {
        cfg: {
          urlPrefix: 'https://cdn.example.com',
          authKey: 'k',
          authTtlSeconds: 14_400,
          urlReusePercent: 100,
        },
        expected: '复用窗口比例',
      },
      {
        cfg: {
          urlPrefix: 'https://cdn.example.com',
          authKey: 'k',
          authTtlSeconds: 10,
          urlReusePercent: 5,
        },
        expected: '复用窗口',
      },
    ];
    for (const { cfg, expected } of invalidConfigs) {
      expect(() => new CdnUrlSigner({ enabled: true, ...cfg })).toThrow(expected);
    }

    const enabled = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://cdn.example.com',
      authKey: 'k',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });
    expect(() => enabled.sign('')).toThrow('非法存储对象键');
    expect(() => enabled.sign('/Cover/a.webp')).toThrow('非法存储对象键');
    expect(() => enabled.sign('Cover/../ExtractManga/a.webp')).toThrow('非法存储对象键');
    expect(() => enabled.sign('Cover/a\\b.webp')).toThrow('非法存储对象键');
    expect(() => enabled.sign('Cover/a\0b.webp')).toThrow('非法存储对象键');
    expect(() => enabled.sign('Cover/a.webp?x=1')).toThrow('非法存储对象键');
    expect(() => enabled.sign('Cover/a.webp#hash')).toThrow('非法存储对象键');
    expect(() => enabled.sign('Cover/a.webp', { nowEpochSec: 0 })).toThrow('正整数');
    expect(() => enabled.sign('Cover/a.webp', { style: 'bad style!' })).toThrow('非法图片分发样式');
  });

  it('StorageModule 按 STORAGE_DRIVER 与 CDN_ENABLED 正确导出启用或禁用态 CdnUrlSigner', async () => {
    const enabledConfig = parseEnv({
      ...BASE_ENV,
      STORAGE_DRIVER: 'cos',
      COS_URL: 'https://cos-origin.example.com',
      CDN_ENABLED: 'true',
      CDN_URL_PREFIX: 'https://storage.moelian.longlian.online',
      CDN_AUTH_KEY: 'di-test-secret',
    });
    const enabledMod = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({ config: enabledConfig }),
        ObservabilityModule,
        StorageModule,
      ],
    }).compile();

    const enabledSigner = enabledMod.get(CdnUrlSigner);
    expect(enabledSigner.isEnabled).toBe(true);
    expectSignedCdnUrl(
      enabledSigner.sign('Cover/019a.webp', { style: 'cover_lg' }),
      '/Cover/019a.webp!cover_lg',
    );
    await enabledMod.close();

    const localConfig = parseEnv({
      ...BASE_ENV,
      STORAGE_DRIVER: 'local',
      CDN_ENABLED: 'true',
    });
    const localMod = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({ config: localConfig }),
        ObservabilityModule,
        StorageModule,
      ],
    }).compile();

    expect(localMod.get(CdnUrlSigner).isEnabled).toBe(false);
    await localMod.close();
  });
});
