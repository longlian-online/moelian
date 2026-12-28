import manifest from './package.json' with { type: 'json' };
import { TIP_CUSTOM_ICONS } from './shared/constants/tip-icons.ts';
import { VUETIFY_ICON_ALIAS_NAMES } from './shared/constants/vuetify-icons.ts';
import { OG_FONT_FAMILY } from './shared/seo/og-card.ts';
import { OG_IMAGE_DIMENSIONS } from './shared/seo/site-meta.ts';
import { APP_VERSION_ENDPOINT } from './shared/utils/app-version.ts';
import { buildThemeBootScript } from './shared/utils/theme-boot.ts';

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

const STATIC_ASSET_CACHE_HEADERS = {
  'cache-control': 'public, max-age=2592000',
};
const DAILY_CACHE_HEADERS = {
  'cache-control': 'public, max-age=86400',
};

export default defineNuxtConfig({
  compatibilityDate: '2026-12-19',
  hooks: {
    'build:manifest'(buildManifest) {
      // 禁止为 Vite 导入的图片自动注入 <link rel="prefetch" as="image">，避免移动端与正常页预下载隐藏书签、错误态插画与非当前主题图。
      for (const file of Object.values(buildManifest)) {
        if (file.assets) {
          file.assets = file.assets.filter(
            (asset) => buildManifest[asset]?.resourceType !== 'image',
          );
        }
      }
    },
  },
  experimental: {
    typedPages: true,
    // 不做 SSG；关闭运行时 payloadExtraction，避免 SWR 路由拆分 _payload.json 引发双倍回源与缓存脑裂。
    payloadExtraction: false,
    // 改由 version-check.client.ts 按可见性与切页事件按需探测 /version.json，关闭 Nuxt 内置 1 小时轮询。
    checkOutdatedBuildInterval: false,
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
    '@nuxt/fonts',
    'nuxt-og-image',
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
  fonts: {
    provider: 'local',
    providers: {
      adobe: false,
      bunny: false,
      fontshare: false,
      fontsource: false,
      google: false,
      googleicons: false,
      npm: false,
    },
    local: {
      dirs: ['app/assets/fonts'],
    },
    families: [
      {
        name: OG_FONT_FAMILY,
        provider: 'local',
        weights: [400, 700],
        styles: ['normal'],
        global: true,
        preload: false,
      },
      { name: 'Songti SC', provider: 'none' },
      { name: 'Kaiti SC', provider: 'none' },
      { name: 'Noto Serif SC', provider: 'none' },
    ],
  },
  ogImage: {
    enabled: !process.env.VITEST && process.env.NODE_ENV !== 'test',
    zeroRuntime: false,
    bundleFonts: true,
    runtimeCacheStorage: {
      driver: 'lru-cache',
      max: 200,
      maxSize: 32 * 1024 * 1024,
      maxEntrySize: 2 * 1024 * 1024,
    },
    defaults: {
      width: OG_IMAGE_DIMENSIONS.width,
      height: OG_IMAGE_DIMENSIONS.height,
      extension: 'png',
      emojis: false,
      cacheMaxAgeSeconds: 60 * 60 * 24 * 3,
    },
    security: {
      strict: true,
      maxDimension: OG_IMAGE_DIMENSIONS.width,
      maxDpr: 2,
      renderTimeout: 10_000,
      imageFetchTimeout: 4000,
      maxQueryParamSize: 2048,
      restrictRuntimeImagesToOrigin: true,
    },
  },
  nitro: {
    // feedsmith 将内部依赖 trousse 放在 dist/node_modules/ 下会被外置追踪遗漏，二者一起内联打包。
    externals: {
      inline: ['feedsmith', 'trousse'],
    },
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
      exclude: ['@moelian/upload-engine/reader'],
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
      ogImageAllowedOrigins: '',
    },
  },

  routeRules: {
    // L1 SWR 公开页
    '/submissions': L1_LIST_SWR_RULE,
    '/submissions/mine': L2_CSR_SHELL_RULE,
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

    // SEO 协议、版本探测、动态 OG 卡片、PWA 固定路径文件与永久重定向（UI 素材归 app/assets/，由 Nuxt 内置 /_nuxt/** 1 年 immutable 托管）
    '/robots.txt': L1_SEO_SWR_RULE,
    '/sitemap.xml': L1_SEO_SWR_RULE,
    '/feed.xml': L1_SEO_SWR_RULE,
    [APP_VERSION_ENDPOINT]: { headers: { 'cache-control': 'no-store' } },
    '/_og/**': {
      headers: {
        'x-content-type-options': 'nosniff',
      },
    },

    '/icons/**': { headers: STATIC_ASSET_CACHE_HEADERS },
    '/favicon.ico': { headers: DAILY_CACHE_HEADERS },
    '/manifest.json': { headers: DAILY_CACHE_HEADERS },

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
      script: [
        {
          key: 'moelian-theme-boot',
          textContent: buildThemeBootScript(),
          tagPriority: 'critical',
        },
      ],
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
