import manifest from './package.json' with { type: 'json' };
import { TIP_CUSTOM_ICONS } from './shared/constants/tip-icons.ts';
import { VUETIFY_ICON_ALIAS_NAMES } from './shared/constants/vuetify-icons.ts';

const parseOptionalPort = (raw: string | undefined): number | undefined => {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535 ? parsed : undefined;
};

const nonEmptyEnv = (raw: string | undefined): string | undefined => {
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
};

const devHmrClientPort = parseOptionalPort(process.env.MAIN_DEV_HMR_CLIENT_PORT);
const devApiProxyTarget = nonEmptyEnv(process.env.MAIN_DEV_API_PROXY_TARGET);
const devApiProxyOrigin = nonEmptyEnv(process.env.MAIN_DEV_API_PROXY_ORIGIN);

const L1_LIST_SWR_RULE = {
  cache: { swr: true, maxAge: 180, staleMaxAge: 3600 },
};
const L1_DETAIL_SWR_RULE = {
  cache: { swr: true, maxAge: 600, staleMaxAge: 3600 },
};
const L1_SEO_SWR_RULE = {
  cache: { swr: true, maxAge: 3600, staleMaxAge: 86400 },
};
const L2_CSR_SHELL_RULE = {
  ssr: false,
  headers: {
    'cache-control': 'public, max-age=0, s-maxage=300',
    'x-robots-tag': 'noindex, follow',
  },
};

const STATIC_IMMUTABLE_CACHE_HEADERS = {
  'cache-control': 'public, max-age=31536000, immutable',
};
const STATIC_ASSET_CACHE_HEADERS = {
  'cache-control': 'public, max-age=2592000',
};
const DAILY_CACHE_HEADERS = {
  'cache-control': 'public, max-age=86400',
};
// radix3 不支持 /*.webp 等后缀通配，根目录静态文件需精确枚举。
const ROOT_STATIC_ASSET_PATHS = [
  '/favicon.ico',
  '/404-error.webp',
  '/default.webp',
  '/error-default.webp',
  '/error.webp',
  '/network-error.webp',
  '/novel-share-yuri-hands.webp',
  '/left-arrow.png',
  '/right-arrow.png',
] as const;
const ROOT_STATIC_ASSET_ROUTE_RULES = Object.fromEntries(
  ROOT_STATIC_ASSET_PATHS.map((path) => [path, { headers: STATIC_ASSET_CACHE_HEADERS }]),
);

export default defineNuxtConfig({
  compatibilityDate: '2026-12-19',
  experimental: {
    typedPages: true,
    // 不做 SSG；关闭运行时 payloadExtraction，避免 SWR 路由拆分 _payload.json 引发双倍回源与缓存脑裂。
    payloadExtraction: false,
  },
  css: ['~/assets/css/reset.css', '~/assets/css/layout.css'],
  components: [
    {
      path: '~/components',
      pathPrefix: false,
    },
  ],
  devtools: { enabled: true },
  typescript: {
    typeCheck: false,
    tsConfig: {
      include: ['../tests/unit/client/**/*'],
    },
    nodeTsConfig: {
      include: ['../vitest.config.mts'],
    },
    serverTsConfig: {
      compilerOptions: {
        noUncheckedIndexedAccess: true,
      },
      include: ['../tests/unit/server/**/*'],
    },
  },
  modules: [
    '@pinia/nuxt',
    '@nuxt/icon',
    [
      'vuetify-nuxt-module',
      {
        moduleOptions: {
          prefixComposables: 'auto',
        },
        vuetifyOptions: {
          theme: {
            defaultTheme: 'light',
            themes: {
              dark: {},
              light: {},
            },
          },
          icons: {
            defaultSet: 'custom',
          },
        },
      },
    ],
    process.env.VITEST || process.env.NODE_ENV === 'test' ? '@nuxt/test-utils/module' : null,
  ],
  icon: {
    mode: 'svg',
    provider: 'none',
    serverBundle: false,
    fallbackToApi: false,
    collections: ['mdi'],
    clientBundle: {
      scan: {
        globInclude: ['**/*.{vue,ts}'],
      },
      icons: [...new Set([...VUETIFY_ICON_ALIAS_NAMES, ...Object.values(TIP_CUSTOM_ICONS)])],
    },
  },
  nitro: {
    storage: {
      cache: {
        driver: 'lru-cache',
        max: 500,
        maxSize: 64 * 1024 * 1024,
        maxEntrySize: 4 * 1024 * 1024,
      },
    },
    ...(devApiProxyTarget !== undefined
      ? {
          devProxy: {
            '/api': {
              target: devApiProxyTarget,
              changeOrigin: true,
              prependPath: true,
              // apps/api 固定下发 Path=/user，代理路径与域名须重写为同源 /api/user 浏览器才会回传会话 Cookie。
              cookieDomainRewrite: '',
              cookiePathRewrite: {
                '/user': '/api/user',
              },
              ...(devApiProxyOrigin !== undefined
                ? { headers: { origin: devApiProxyOrigin } }
                : {}),
            },
          },
        }
      : {}),
  },

  vite: {
    optimizeDeps: {
      include: [
        '@orpc/client',
        '@orpc/contract',
        '@orpc/openapi',
        '@orpc/openapi/fetch',
        'qrcode',
        'uuidv7',
        'vue-advanced-cropper',
        'zod',
      ],
    },
    server: {
      allowedHosts: ['.moelian.orb.local'],
      ...(devHmrClientPort !== undefined
        ? { ws: { clientPort: devHmrClientPort, protocol: 'wss' } }
        : {}),
    },
  },

  runtimeConfig: {
    apiInternalBaseUrl: '',
    public: {
      appName: 'moelian',
      appVersion: manifest.version,
      umamiWebsiteId: '',
      umamiScriptUrl: '',
      siteUrl: 'https://moelian.longlian.online',
      apiBaseUrl: 'http://localhost:3001',
    },
  },

  routeRules: {
    // L1 SWR 公开页
    '/manga': L1_LIST_SWR_RULE,
    '/novel': L1_LIST_SWR_RULE,
    '/manga/*': L1_DETAIL_SWR_RULE,
    '/novel/*': L1_DETAIL_SWR_RULE,
    '/classify': L1_DETAIL_SWR_RULE,
    '/classify/*': L1_DETAIL_SWR_RULE,
    // L2 CSR 交互与阅读器壳页
    '/manga/chapter/*': L2_CSR_SHELL_RULE,
    '/novel/chapter/*': L2_CSR_SHELL_RULE,
    '/search': L2_CSR_SHELL_RULE,
    '/shelf': L2_CSR_SHELL_RULE,
    '/setting': L2_CSR_SHELL_RULE,
    '/contact': L2_CSR_SHELL_RULE,
    // 静态资源、SEO 协议与永久重定向
    '/_nuxt/**': { headers: STATIC_IMMUTABLE_CACHE_HEADERS },
    '/bookmarks/**': { headers: STATIC_ASSET_CACHE_HEADERS },
    '/themes/**': { headers: STATIC_ASSET_CACHE_HEADERS },
    '/icons/**': { headers: STATIC_ASSET_CACHE_HEADERS },
    '/fonts/**': { headers: STATIC_ASSET_CACHE_HEADERS },
    '/community/**': { headers: STATIC_ASSET_CACHE_HEADERS },
    ...ROOT_STATIC_ASSET_ROUTE_RULES,
    '/manifest.json': { headers: DAILY_CACHE_HEADERS },
    '/robots.txt': L1_SEO_SWR_RULE,
    '/sitemap.xml': L1_SEO_SWR_RULE,
    '/': {
      redirect: { to: '/manga', statusCode: 301 },
      headers: DAILY_CACHE_HEADERS,
    },
    '/apple-touch-icon.png': {
      redirect: { to: '/icons/apple-touch-icon.png', statusCode: 301 },
      headers: DAILY_CACHE_HEADERS,
    },
  },

  app: {
    head: {
      htmlAttrs: {
        lang: 'zh-CN',
      },
      meta: [
        { name: 'theme-color', content: '#ffffff' },
        { name: 'format-detection', content: 'telephone=no' },
        { name: 'mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-title', content: 'moelian' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
      ],
      link: [
        { rel: 'manifest', href: '/manifest.json' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/icons/apple-touch-icon.png' },
        {
          rel: 'icon',
          type: 'image/x-icon',
          href: '/favicon.ico',
        },
      ],
    },
  },
});
