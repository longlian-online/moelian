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

export default defineNuxtConfig({
  compatibilityDate: '2026-12-19',
  experimental: {
    typedPages: true,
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
  nitro:
    devApiProxyTarget !== undefined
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
      : {},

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
    '/': { redirect: { to: '/manga', statusCode: 301 } },
    '/apple-touch-icon.png': {
      redirect: { to: '/icons/apple-touch-icon.png', statusCode: 301 },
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
