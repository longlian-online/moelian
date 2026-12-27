import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  hasForbiddenOgHtmlParam,
  isOgImagePath,
  isSafeOgRequestPath,
  resolveOgCoverAllowedOrigins,
  sanitizeOgCoverUrl,
} from '#shared/seo/og-card';
import { siteMeta } from '#shared/seo/site-meta';
import { resolveSiteOrigin } from '#shared/utils/site-origin';

import ogGuardMiddleware, { assertSafeOgRequest } from '../../../server/middleware/og-guard';
import siteConfigBridgePlugin, {
  syncSiteConfigFromRuntime,
} from '../../../server/plugins/site-config-bridge';

const { useRuntimeConfigMock, createErrorMock } = vi.hoisted(() => {
  const useRuntimeConfig = vi.fn<(event?: unknown) => unknown>();
  const createError = vi.fn<(input: { statusCode: number; statusMessage: string }) => Error>(
    (input) => Object.assign(new Error(input.statusMessage), input),
  );
  vi.stubGlobal('defineNitroPlugin', <T>(plugin: T) => plugin);
  vi.stubGlobal('defineEventHandler', <T>(handler: T) => handler);
  vi.stubGlobal('useRuntimeConfig', useRuntimeConfig);
  vi.stubGlobal('createError', createError);
  return {
    useRuntimeConfigMock: useRuntimeConfig,
    createErrorMock: createError,
  };
});

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: useRuntimeConfigMock,
}));

describe('site-config-bridge 与 OG 卡片安全工具', () => {
  afterEach(() => {
    useRuntimeConfigMock.mockReset();
    createErrorMock.mockReset();
  });

  it('syncSiteConfigFromRuntime 透传 event、钉死 siteConfigNitroOrigin 并桥接规范站点 Origin', () => {
    useRuntimeConfigMock.mockReturnValue({
      public: { siteUrl: 'https://moelian.longlian.online/sub/?a=1' },
    });

    const pushed: Array<Record<string, unknown>> = [];
    const event = { context: { siteConfigNitroOrigin: 'http://evil-forwarded.test:8080' } };
    const origin = syncSiteConfigFromRuntime({
      event,
      siteConfig: {
        push: (entry) => {
          pushed.push(entry);
        },
      },
    });

    expect(useRuntimeConfigMock).toHaveBeenCalledWith(event);
    expect(origin).toBe('https://moelian.longlian.online');
    expect(event.context.siteConfigNitroOrigin).toBe('https://moelian.longlian.online');
    expect(pushed).toEqual([
      {
        _context: 'moelian:site-config-bridge',
        _priority: 1,
        url: 'https://moelian.longlian.online',
        name: 'moelian',
        description: siteMeta.description,
        defaultLocale: 'zh-CN',
      },
    ]);
  });

  it('resolveSiteOrigin 剥离路径/查询并拒绝非法协议或坏 URL，未配置 siteUrl 时回退请求 Origin', () => {
    expect(resolveSiteOrigin('https://moelian.longlian.online/foo?x=1', 'http://localhost')).toBe(
      'https://moelian.longlian.online',
    );
    expect(resolveSiteOrigin('not-a-valid-url', 'https://preview.moelian.test/path')).toBe(
      'https://preview.moelian.test',
    );
    expect(resolveSiteOrigin('javascript:alert(1)', 'https://preview.moelian.test')).toBe(
      'https://preview.moelian.test',
    );
    expect(resolveSiteOrigin('', '')).toBe('');

    useRuntimeConfigMock.mockReturnValue({
      public: { siteUrl: '   ' },
    });

    const hooks = new Map<string, (...args: Array<unknown>) => void>();
    const fakeNitroApp = {
      hooks: {
        hook: (name: string, fn: (...args: Array<unknown>) => void) => {
          hooks.set(name, fn);
        },
      },
    };
    siteConfigBridgePlugin(fakeNitroApp as Parameters<typeof siteConfigBridgePlugin>[0]);

    const pushed: Array<{ url: string }> = [];
    const event = { context: { siteConfigNitroOrigin: 'https://preview.moelian.test' } };
    hooks.get('site-config:init')?.({
      event,
      siteConfig: {
        push: (entry: { url: string }) => {
          pushed.push(entry);
        },
      },
    });
    expect(pushed[0]?.url).toBe('https://preview.moelian.test');
    expect(event.context.siteConfigNitroOrigin).toBe('https://preview.moelian.test');
  });

  it('og-guard 按白名单校验 /_og/** 扩展名、长度与参数键，并避免对 v2html_/basicHTML_ 误报', () => {
    expect(isOgImagePath('/_og/d/test.png')).toBe(true);
    expect(isOgImagePath('/_og/r/manga/101.png?foo=1')).toBe(true);
    expect(isOgImagePath('/manga')).toBe(false);

    // 修复字符类 Bug 后，v2html_ / basicHTML_ 等正常内容不再误触发 html_ 拦截。
    expect(hasForbiddenOgHtmlParam(`/_og/d/${['c_MoelianCard', 'html_abc'].join('%2C')}.png`)).toBe(
      true,
    );
    expect(hasForbiddenOgHtmlParam('/_og/d/c_MoelianCard,title_v2html_guide.png')).toBe(false);
    expect(hasForbiddenOgHtmlParam('/_og/d/c_MoelianCard,title_basicHTML_101.png')).toBe(false);

    const validSignedPath = `/_og/d/${['c_MoelianCard', 'variant_page', 'title_basicHTML__101', 'subtitle_test', 'p_Ii9tYW5nYS8xMDEi', 's_abc123'].join('%2C')}.png`;
    expect(isSafeOgRequestPath(validSignedPath)).toBe(true);
    expect(isSafeOgRequestPath('/_og/d/o_abcd1234,s_sig123.png')).toBe(true);
    expect(isSafeOgRequestPath('/_og/r/manga/101.png')).toBe(true);
    expect(isSafeOgRequestPath('/_og/r/manga/101')).toBe(true);
    expect(() => assertSafeOgRequest(validSignedPath)).not.toThrow();
    expect(() =>
      ogGuardMiddleware({
        path: validSignedPath,
        node: { req: { url: validSignedPath } },
      } as Parameters<typeof ogGuardMiddleware>[0]),
    ).not.toThrow();

    // 拦截非 PNG 扩展名（含生产 .html）、超长路径与 takumi_/cache_/props_/html_ 等危险参数。
    const dangerousPaths = [
      `/_og/d/html_${encodeURIComponent('<h1>x</h1>')}.png`,
      '/_og/d/c_MoelianCard,title_OK.html',
      '/_og/d/c_MoelianCard,title_OK.svg',
      '/_og/d/c_MoelianCard,title_OK.mp4',
      '/_og/r/manga/101.html',
      '/_og/d/c_MoelianCard,takumi_e30.png',
      '/_og/d/c_MoelianCard,cache_0.png',
      '/_og/d/c_MoelianCard,cache_31536000.png',
      '/_og/d/c_MoelianCard,props_e30.png',
      '/_og/d/c_MoelianCard,fonts_foo.png',
      '/_og/d/c_MoelianCard,badge_legacy.png',
      '/_og/d/c_MoelianCard,description_leak.png',
      '/_og/d/c_MoelianCard,host_evil.png',
      `/_og/d/c_MoelianCard,title_${'a'.repeat(2100)}.png`,
    ];
    for (const badPath of dangerousPaths) {
      expect(isSafeOgRequestPath(badPath)).toBe(false);
      expect(() =>
        ogGuardMiddleware({
          path: badPath,
          node: { req: { url: badPath } },
        } as Parameters<typeof ogGuardMiddleware>[0]),
      ).toThrow('Invalid OG image parameters');
    }
  });

  it('sanitizeOgCoverUrl 严格校验 Origin/同主域与安全相对路径，并防御非字符串入参', () => {
    const origins = resolveOgCoverAllowedOrigins({
      siteUrl: 'https://moelian.longlian.online/',
      apiBaseUrl: 'http://localhost:3001',
      extraOrigins: 'https://bucket.cos.ap-shanghai.myqcloud.com, invalid-url',
    });
    expect(origins).toEqual([
      'https://moelian.longlian.online',
      'http://localhost:3001',
      'https://bucket.cos.ap-shanghai.myqcloud.com',
    ]);

    // 非字符串入参（如 URL 参数数字/布尔强转）安全返回 null，不抛 TypeError。
    expect(sanitizeOgCoverUrl(123, { allowedOrigins: origins })).toBeNull();
    expect(sanitizeOgCoverUrl(true, { allowedOrigins: origins })).toBeNull();
    expect(sanitizeOgCoverUrl(null, { allowedOrigins: origins })).toBeNull();

    // 同主域 /Cover/ 放行，第三方域即使带 /Cover/...!cover_share 也必须拒绝。
    expect(
      sanitizeOgCoverUrl('https://storage.moelian.longlian.online/Cover/019a.webp!cover_share', {
        allowedOrigins: origins,
      }),
    ).toBe('https://storage.moelian.longlian.online/Cover/019a.webp!cover_share');
    expect(
      sanitizeOgCoverUrl('https://bucket.cos.ap-shanghai.myqcloud.com/Cover/direct.webp', {
        allowedOrigins: origins,
      }),
    ).toBe('https://bucket.cos.ap-shanghai.myqcloud.com/Cover/direct.webp');
    expect(
      sanitizeOgCoverUrl('https://other-bucket.cos.ap-shanghai.myqcloud.com/Cover/pwn.webp', {
        allowedOrigins: origins,
      }),
    ).toBeNull();
    expect(
      sanitizeOgCoverUrl('https://evil.example.com/Cover/pwn.png!cover_share', {
        allowedOrigins: origins,
      }),
    ).toBeNull();
    expect(
      sanitizeOgCoverUrl('https://longlian.online.evil.com/Cover/pwn.png!cover_share', {
        allowedOrigins: origins,
      }),
    ).toBeNull();
    expect(
      sanitizeOgCoverUrl('http://127.0.0.1:8080/Cover/internal.png!cover_share', {
        allowedOrigins: origins,
      }),
    ).toBeNull();
    expect(
      sanitizeOgCoverUrl(
        'https://storage.moelian.longlian.online/Cover/019a.webp!cover_share?token=abc',
        { allowedOrigins: origins },
      ),
    ).toBeNull();

    // 相对路径仅放行 /icons/ 与 /_nuxt/，禁止 /_og/ 递归与任意站内路径。
    expect(sanitizeOgCoverUrl('/icons/pwa-512.png')).toBe('/icons/pwa-512.png');
    expect(sanitizeOgCoverUrl('/_nuxt/cover.webp')).toBe('/_nuxt/cover.webp');
    expect(sanitizeOgCoverUrl('/_og/d/c_MoelianCard.png')).toBeNull();
    expect(sanitizeOgCoverUrl('/internal/secret')).toBeNull();
    expect(sanitizeOgCoverUrl('/icons/../secret.png')).toBeNull();
    expect(sanitizeOgCoverUrl('//evil.example.com/x.png')).toBeNull();

    expect(
      sanitizeOgCoverUrl('http://localhost:3001/__dev/storage/Cover/dev.webp', {
        allowedOrigins: origins,
      }),
    ).toBe('http://localhost:3001/__dev/storage/Cover/dev.webp');
  });
});
