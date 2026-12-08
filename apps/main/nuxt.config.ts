import { fileURLToPath } from 'node:url';

const parseOptionalPort = (raw: string | undefined): number | undefined => {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535 ? parsed : undefined;
};

const devHmrClientPort = parseOptionalPort(process.env.MAIN_DEV_HMR_CLIENT_PORT);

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
      include: ['../observability/**/*', '../tests/smoke/**/*', '../vitest.config.mts'],
    },
    serverTsConfig: {
      compilerOptions: {
        noUncheckedIndexedAccess: true,
      },
      include: ['../tests/integration/**/*', '../tests/unit/server/**/*'],
    },
    sharedTsConfig: {
      include: ['../tests/unit/shared/**/*'],
    },
  },
  modules: [
    'nuxt-api-shield',
    'nuxt-auth-utils',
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
  nuxtApiShield: {
    limit: {
      max: 3,
      duration: 600,
      ban: 600,
    },
    routes: [
      '/api/web/feedback',
      {
        path: '/api/web/reader-classification',
        max: 5,
        duration: 600,
        ban: 600,
      },
    ],
    retryAfterHeader: true,
    delayOnBan: true,
    ipTTL: 86400,
    security: {
      trustXForwardedFor: false,
      trustedProxyHops: 1,
    },
  },
  nitro: {
    storage: {
      shield: {
        driver: 'memory',
      },
    },
    externals: {
      // nitro-dev 开启 externals.trace: false 时，node-externals 会把 server/ 外的 .mjs 退化为
      // 错误的相对路径 external（.nuxt/dev/index.mjs），因此显式 inline observability/。
      inline: [fileURLToPath(new URL('./observability/', import.meta.url))],
    },
    experimental: {
      asyncContext: true,
      tasks: true,
    },
    scheduledTasks: {
      '0 0 1 * * ?': ['resource_clean'],
      '*/15 * * * *': ['shield:cleanBans'],
      '0 0 * * *': ['shield:cleanIpData'],
    },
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
    privateRoute: ['/api/admin'],
    apiInternalBaseUrl: process.env.NUXT_API_INTERNAL_BASE_URL ?? '',
    public: {
      appName: 'moelian',
      umamiWebsiteId: '',
      siteUrl:
        process.env.NUXT_PUBLIC_SITE_URL && process.env.NUXT_PUBLIC_SITE_URL.length > 0
          ? process.env.NUXT_PUBLIC_SITE_URL
          : 'https://moelian.longlian.online',
      apiBaseUrl: process.env.NUXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001',
    },
    storage: {
      cos: {
        secretId: process.env.NUXT_STORAGE_COS_SECRET_ID,
        secretKey: process.env.NUXT_STORAGE_COS_SECRET_KEY,
        bucket: process.env.NUXT_STORAGE_COS_BUCKET,
        region: process.env.NUXT_STORAGE_COS_REGION,
        url: process.env.NUXT_STORAGE_COS_URL,
        domain: process.env.NUXT_STORAGE_COS_DOMAIN,
      },
    },
  },

  routeRules: {
    '/': { redirect: { to: '/manga', statusCode: 301 } },
    '/apple-touch-icon.png': {
      redirect: { to: '/icons/apple-touch-icon.png', statusCode: 301 },
    },
    '/admin/**': { ssr: false },
    '/login': { ssr: false },
  },

  app: {
    head: {
      htmlAttrs: {
        lang: 'zh-CN',
      },
      meta: [
        { name: 'theme-color', content: '#ffffff' },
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
    // nuxt-auth-utils@0.6.2 导出 default: any 会使 NuxtAppInjections 交叉类型坍缩为 any，
    // 在此收窄 InjectionType 拦截 any 成员，避免污染 $tip / $pinia 等插件注入类型。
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
          return content
            .replaceAll(/(\/vuetify-nuxt-module\/dist\/runtime\/plugins\/[\w-]+)\.mjs"/g, '$1"')
            .replace(
              'type InjectionType<A extends Plugin> = A extends {default: Plugin<infer T>} ? Decorate<T> : unknown',
              'type InjectionType<A> = 0 extends 1 & A ? unknown : A extends {default: Plugin<infer T>} ? (0 extends 1 & T ? unknown : Decorate<T>) : unknown',
            );
        },
      };
    },
  },
});
