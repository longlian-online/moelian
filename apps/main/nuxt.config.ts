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
  compatibilityDate: '2025-05-15',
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
    [
      'vuetify-nuxt-module',
      {
        moduleOptions: {
          prefixComposables: true,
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
            defaultSet: 'mdi',
            sets: 'mdi',
          },
        },
      },
    ],
    process.env.VITEST || process.env.NODE_ENV === 'test' ? '@nuxt/test-utils/module' : null,
  ],
  nitro: {
    experimental: {
      asyncContext: true,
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
  build: {
    transpile: ['vuetify'],
  },

  vite: {
    server: {
      allowedHosts: ['.moelian.orb.local'],
      ...(devHmrClientPort !== undefined
        ? { hmr: { clientPort: devHmrClientPort, protocol: 'wss' } }
        : {}),
    },
  },

  runtimeConfig: {
    apiInternalBaseUrl: process.env.NUXT_API_INTERNAL_BASE_URL ?? '',
    public: {
      appName: 'moelian',
      umamiWebsiteId: '',
      umamiScriptUrl: '',
      siteUrl:
        process.env.NUXT_PUBLIC_SITE_URL && process.env.NUXT_PUBLIC_SITE_URL.length > 0
          ? process.env.NUXT_PUBLIC_SITE_URL
          : 'https://moelian.longlian.online',
      apiBaseUrl: process.env.NUXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001',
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

  hooks: {
    'app:templates': (app) => {
      const index = app.templates.findIndex(
        (template) => template.filename === 'types/plugins.d.ts',
      );
      const template = app.templates[index];
      const originalGetContents = template?.getContents;
      if (!template || !originalGetContents) {
        return;
      }
      app.templates[index] = {
        ...template,
        getContents: async (ctx) => {
          const content = await originalGetContents(ctx);
          // 0.16.x 的运行时插件以 .mjs 发布，类型声明则使用 .d.ts。
          return content.replaceAll(
            /(\/vuetify-nuxt-module\/dist\/runtime\/plugins\/[\w-]+)\.mjs"/g,
            '$1"',
          );
        },
      };
    },
  },
});
