import { readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { APP_VERSION_ENDPOINT } from '../../apps/main/shared/utils/app-version.ts';
import { REPO_ROOT } from './run-oxlint.ts';

const MAIN_DIR = resolve(REPO_ROOT, 'apps/main');
const MAIN_PAGES_DIR = resolve(MAIN_DIR, 'app/pages');
const MAIN_SERVER_ROUTES_DIR = resolve(MAIN_DIR, 'server/routes');
const MAIN_PUBLIC_DIR = resolve(MAIN_DIR, 'public');
const DYNAMIC_SEGMENT_RE = /^\[[^\]]+\]$/;
const VUE_EXT_RE = /\.vue$/;
const SERVER_ROUTE_EXT_RE = /(?:\.(?:get|post|put|patch|delete|head|options))?\.ts$/;
const SEO_SWR_ROUTES = ['/robots.txt', '/sitemap.xml', '/feed.xml'] as const;
const OG_IMAGE_ROUTE = '/_og/**';
const DYNAMIC_SSR_ROUTES = new Set<string>(['/']);
const REDIRECT_ROUTES = ['/apple-touch-icon.png'] as const;
const ALLOWED_PUBLIC_RULE_KEYS = new Set<string>(['/favicon.ico', '/manifest.json', '/icons/**']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const collectFilesByExtension = (dir: string, ext: string): Array<string> => {
  const results: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name.startsWith('[.oxlint-probe-')) continue;
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesByExtension(fullPath, ext));
    } else if (entry.name.endsWith(ext)) {
      results.push(fullPath);
    }
  }
  return results;
};

const fileToRoutePattern = (baseDir: string, absolutePath: string, extRe: RegExp): string => {
  const rel = relative(baseDir, absolutePath).replaceAll('\\', '/').replace(extRe, '');
  const segments = rel.split('/');
  if (segments.at(-1) === 'index') {
    segments.pop();
  }
  const normalized = segments.map((segment) => (DYNAMIC_SEGMENT_RE.test(segment) ? '*' : segment));
  return normalized.length === 0 ? '/' : `/${normalized.join('/')}`;
};

const collectPublicRuleKeys = (): Array<string> => {
  const keys: Array<string> = [];
  for (const entry of readdirSync(MAIN_PUBLIC_DIR, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    keys.push(entry.isDirectory() ? `/${entry.name}/**` : `/${entry.name}`);
  }
  return keys;
};

const getRuleHeader = (rule: Record<string, unknown>, name: string): string | undefined => {
  const headers = rule.headers;
  if (!isRecord(headers)) return undefined;
  const value = headers[name];
  return typeof value === 'string' ? value : undefined;
};

const isValidL1SwrRule = (rule: unknown): boolean => {
  if (!isRecord(rule) || rule.ssr === false || rule.prerender === true) return false;
  if (!isRecord(rule.cache)) return false;
  return (
    rule.cache.swr === true &&
    typeof rule.cache.maxAge === 'number' &&
    rule.cache.maxAge > 0 &&
    typeof rule.cache.staleMaxAge === 'number' &&
    rule.cache.staleMaxAge > 0
  );
};

const isValidL2CsrRule = (rule: unknown): boolean => {
  if (!isRecord(rule) || rule.ssr !== false || rule.prerender === true) return false;
  if (rule.cache !== undefined || rule.swr !== undefined) return false;
  const cacheControl = getRuleHeader(rule, 'cache-control') ?? '';
  const robotsTag = getRuleHeader(rule, 'x-robots-tag') ?? '';
  return cacheControl.includes('max-age=0') && robotsTag === 'noindex, follow';
};

const isValidNoStoreRule = (rule: unknown): boolean => {
  if (!isRecord(rule) || rule.prerender === true) return false;
  if (rule.cache !== undefined || rule.swr !== undefined) return false;
  const cacheControl = getRuleHeader(rule, 'cache-control') ?? '';
  return cacheControl.includes('no-store');
};

const isValidDynamicSsrRule = (rule: unknown): boolean =>
  isValidNoStoreRule(rule) && isRecord(rule) && rule.ssr !== false;

let mainConfig: Record<string, unknown> = {};

const getRouteRules = (): Record<string, unknown> =>
  isRecord(mainConfig.routeRules) ? mainConfig.routeRules : {};

beforeAll(async () => {
  vi.stubGlobal('defineNuxtConfig', <T>(config: T) => config);
  const configUrl = pathToFileURL(resolve(MAIN_DIR, 'nuxt.config.ts')).href;
  const loaded: unknown = await import(configUrl);
  if (!isRecord(loaded) || !isRecord(loaded.default)) {
    throw new Error('无法读取 apps/main/nuxt.config.ts 默认导出');
  }
  mainConfig = loaded.default;
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('apps/main 分层渲染与缓存规则单一真源门禁', () => {
  it('显式关闭 payloadExtraction、inlineRouteRules 与 checkOutdatedBuildInterval，且启用有界 lru-cache 存储', () => {
    const experimental = isRecord(mainConfig.experimental) ? mainConfig.experimental : {};
    expect(experimental.payloadExtraction).toBe(false);
    expect(experimental.inlineRouteRules).not.toBe(true);
    expect(experimental.checkOutdatedBuildInterval).toBe(false);

    const nitro = isRecord(mainConfig.nitro) ? mainConfig.nitro : {};
    const storage = isRecord(nitro.storage) ? nitro.storage : {};
    const cacheStorage = isRecord(storage.cache) ? storage.cache : {};
    expect(cacheStorage.driver).toBe('lru-cache');
    expect(cacheStorage.max).toBeGreaterThan(0);
    expect(cacheStorage.maxSize).toBeGreaterThan(0);
    expect(cacheStorage.maxEntrySize).toBeGreaterThan(0);

    const hooks = isRecord(mainConfig.hooks) ? mainConfig.hooks : {};
    const buildManifestHook = hooks['build:manifest'];
    if (typeof buildManifestHook !== 'function') {
      throw new Error(
        'nuxt.config.ts 必须配置 hooks["build:manifest"] 以禁用图片 prefetch 带宽浪费',
      );
    }
    const sampleManifest: Record<string, { assets?: Array<string>; resourceType?: string }> = {
      entry: { assets: ['art-01.webp', 'tagline.woff2'] },
      'art-01.webp': { resourceType: 'image' },
      'tagline.woff2': { resourceType: 'font' },
    };
    (buildManifestHook as (manifest: typeof sampleManifest) => void)(sampleManifest);
    expect(sampleManifest.entry?.assets).toEqual(['tagline.woff2']);

    const app = isRecord(mainConfig.app) ? mainConfig.app : {};
    const head = isRecord(app.head) ? app.head : {};
    const scripts = Array.isArray(head.script) ? head.script : [];
    const bootScript = scripts.find(
      (entry): entry is Record<string, unknown> =>
        isRecord(entry) && entry.key === 'moelian-theme-boot',
    );
    expect(bootScript, 'app.head.script 必须注入同步首帧引导脚本 moelian-theme-boot').toBeDefined();
    expect(bootScript?.tagPriority).toBe('critical');
    expect(bootScript?.async).toBeUndefined();
    expect(bootScript?.defer).toBeUndefined();
    expect(typeof bootScript?.textContent).toBe('string');
  });

  it('全站所有页面路由 100% 在 nuxt.config.ts#routeRules 显式归位为 L1 SWR 或 L2 CSR，且零 prerender', () => {
    const routeRules = getRouteRules();
    const pagePatterns = collectFilesByExtension(MAIN_PAGES_DIR, '.vue')
      .map((file) => fileToRoutePattern(MAIN_PAGES_DIR, file, VUE_EXT_RE))
      .toSorted();
    expect(pagePatterns.length).toBeGreaterThan(0);

    for (const [pattern, rule] of Object.entries(routeRules)) {
      const prerender = isRecord(rule) ? rule.prerender : undefined;
      expect(prerender, `${pattern} 禁止启用构建期 prerender`).not.toBe(true);
    }

    for (const pattern of pagePatterns) {
      const rule = routeRules[pattern];
      expect(
        rule,
        `页面路由 ${pattern} 必须在 apps/main/nuxt.config.ts#routeRules 显式登记`,
      ).toBeDefined();
      const isDynamicSsr = DYNAMIC_SSR_ROUTES.has(pattern);
      const validRule = isDynamicSsr
        ? isValidDynamicSsrRule(rule)
        : isValidL1SwrRule(rule) || isValidL2CsrRule(rule);
      expect(
        validRule,
        `页面路由 ${pattern} 必须满足 ${isDynamicSsr ? '动态 SSR（ssr !== false、无 cache/swr 且 cache-control: no-store）' : 'L1 SWR（cache.swr + maxAge + staleMaxAge）或 L2 CSR（ssr: false + max-age=0 + x-robots-tag: noindex, follow）'} 契约`,
      ).toBe(true);
    }
  });

  it('服务端路由、public 协议固定文件与 301 重定向均有完整缓存头，且不把 UI 素材堆进 public/ 或手写 /_nuxt/**', () => {
    const routeRules = getRouteRules();
    const serverRoutePatterns = collectFilesByExtension(MAIN_SERVER_ROUTES_DIR, '.ts')
      .map((file) => fileToRoutePattern(MAIN_SERVER_ROUTES_DIR, file, SERVER_ROUTE_EXT_RE))
      .toSorted();
    expect(serverRoutePatterns.length).toBeGreaterThan(0);

    for (const serverRoute of serverRoutePatterns) {
      const rule = routeRules[serverRoute];
      expect(
        rule,
        `服务端路由 ${serverRoute} 必须在 apps/main/nuxt.config.ts#routeRules 显式登记`,
      ).toBeDefined();
      expect(
        isValidL1SwrRule(rule) || isValidNoStoreRule(rule),
        `服务端路由 ${serverRoute} 必须声明有效 SWR 或 cache-control: no-store 规则`,
      ).toBe(true);
    }

    for (const seoRoute of SEO_SWR_ROUTES) {
      expect(
        isValidL1SwrRule(routeRules[seoRoute]),
        `SEO 协议路由 ${seoRoute} 必须声明有效 SWR 缓存规则`,
      ).toBe(true);
    }

    expect(
      isValidNoStoreRule(routeRules[APP_VERSION_ENDPOINT]),
      `${APP_VERSION_ENDPOINT} 必须声明 cache-control: no-store 且禁止启用 SWR 缓存`,
    ).toBe(true);

    const ogRule = routeRules[OG_IMAGE_ROUTE];
    expect(ogRule, `${OG_IMAGE_ROUTE} 必须在 routeRules 显式登记`).toBeDefined();
    expect(
      isRecord(ogRule) ? ogRule.cache : undefined,
      `${OG_IMAGE_ROUTE} 严禁挂 Nitro cache 小写化规则`,
    ).toBeUndefined();
    expect(
      isRecord(ogRule) ? ogRule.swr : undefined,
      `${OG_IMAGE_ROUTE} 严禁挂 Nitro swr 规则`,
    ).toBeUndefined();
    expect(
      isRecord(ogRule) ? getRuleHeader(ogRule, 'x-content-type-options') : undefined,
      `${OG_IMAGE_ROUTE} 必须声明安全响应头`,
    ).toBe('nosniff');

    // 守卫 OG 专用中文字体绝不在普通 HTML 页全局 preload，且 OG 缓存独立于 L1 SWR 并开启严格签名。
    const fonts = isRecord(mainConfig.fonts) ? mainConfig.fonts : {};
    const fontFamilies = Array.isArray(fonts.families) ? fonts.families : [];
    const ogFont = fontFamilies.find(
      (entry): entry is Record<string, unknown> =>
        isRecord(entry) && entry.name === 'MoelianOgSerif',
    );
    expect(ogFont, 'fonts.families 必须声明离线 OG 字体 MoelianOgSerif').toBeDefined();
    expect(ogFont?.preload, 'MoelianOgSerif 仅用于 OG 渲染，严禁在普通 HTML 页全局 preload').toBe(
      false,
    );

    const ogImage = isRecord(mainConfig.ogImage) ? mainConfig.ogImage : {};
    const ogCache = isRecord(ogImage.runtimeCacheStorage) ? ogImage.runtimeCacheStorage : {};
    expect(
      ogCache.driver,
      'ogImage.runtimeCacheStorage 必须使用独立有界 lru-cache 对象，避免挤出 L1 SWR 缓存',
    ).toBe('lru-cache');
    expect(ogCache.max).toBeGreaterThan(0);
    expect(ogCache.maxSize).toBeGreaterThan(0);

    const ogSecurity = isRecord(ogImage.security) ? ogImage.security : {};
    expect(ogSecurity.secret, '生产 OG 渲染必须启用 NUXT_APP_SECRET URL 签名').not.toBe(false);
    expect(ogSecurity.strict).toBe(true);
    expect(ogSecurity.restrictRuntimeImagesToOrigin).toBe(true);

    expect(
      routeRules['/_nuxt/**'],
      'Nuxt 4 已内置 /_nuxt/**（1 年 immutable）与 /_nuxt/builds/**（1s）缓存头，无需在 routeRules 重复声明',
    ).toBeUndefined();

    for (const redirectRoute of REDIRECT_ROUTES) {
      const rule = routeRules[redirectRoute];
      expect(
        isRecord(rule) ? rule.redirect : undefined,
        `${redirectRoute} 必须声明重定向`,
      ).toBeDefined();
      expect(
        isRecord(rule) ? getRuleHeader(rule, 'cache-control') : undefined,
        `${redirectRoute} 必须声明 cache-control`,
      ).toBeTruthy();
    }

    const publicKeys = collectPublicRuleKeys();
    const disallowedPublicKeys = publicKeys.filter((key) => !ALLOWED_PUBLIC_RULE_KEYS.has(key));
    expect(
      disallowedPublicKeys,
      '应用 UI 素材请放 apps/main/app/assets/ 走 Vite 内容哈希与内置 /_nuxt/** 1 年 immutable 缓存；apps/main/public/ 仅限协议固定路径文件（favicon.ico、manifest.json、icons/）',
    ).toEqual([]);

    for (const ruleKey of publicKeys) {
      const rule = routeRules[ruleKey];
      expect(
        isRecord(rule) ? getRuleHeader(rule, 'cache-control') : undefined,
        `public 资源规则键 ${ruleKey} 必须在 nuxt.config.ts#routeRules 配置 cache-control`,
      ).toBeTruthy();
    }

    const expectedRuleKeys = new Set<string>([
      ...collectFilesByExtension(MAIN_PAGES_DIR, '.vue').map((file) =>
        fileToRoutePattern(MAIN_PAGES_DIR, file, VUE_EXT_RE),
      ),
      ...serverRoutePatterns,
      OG_IMAGE_ROUTE,
      ...REDIRECT_ROUTES,
      ...publicKeys,
    ]);
    const unexpectedKeys = Object.keys(routeRules).filter((key) => !expectedRuleKeys.has(key));
    expect(unexpectedKeys).toEqual([]);
  });
});
