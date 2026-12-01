import { fileURLToPath } from 'node:url';

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-05-15',
  components: [
    {
      path: '~/components',
      pathPrefix: false, // 关闭路径前缀
    },
  ],
  devtools: { enabled: true },
  typescript: {
    typeCheck: false,
    tsConfig: {
      include: ['../tests/unit/client/**/*'],
    },
    nodeTsConfig: {
      include: [
        '../knip.config.mts',
        '../lint/**/*',
        '../observability/**/*',
        '../oxfmt.config.mts',
        '../oxlint.config.mts',
        '../prisma.config.mts',
        '../script/**/*.mts',
        '../tests/smoke/**/*',
        '../vitest.config.mts',
      ],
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
          // 配置图标
          icons: {
            defaultSet: 'mdi', // 指定默认使用 mdi
            sets: 'mdi', // 这里告诉 Vuetify 'mdi' 指的是本地 CSS 图标集 (mdi-*)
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
      // observability/ 位于 serverDir（server/）之外；nitro-dev 开启 externals.trace: false 时，
      // node-externals 会将 .mjs 标记为外部模块并被 node-resolve 退化为相对路径 external，
      // 导致 .nuxt/dev/index.mjs 产出错误的九级相对路径（指向 /observability/telemetry.mjs）。
      inline: [fileURLToPath(new URL('./observability/', import.meta.url))],
    },
    experimental: {
      asyncContext: true,
      tasks: true,
    },
    scheduledTasks: {
      // 每小时第 5 分钟统计上一整点小时的作品阅读指标。
      '5 * * * *': ['work_metrics'],
      '0 0 1 * * ?': ['resource_clean'],
      '*/15 * * * *': ['shield:cleanBans'],
      '0 0 * * *': ['shield:cleanIpData'],
    },
  },
  build: {
    transpile: ['vuetify'],
  },

  runtimeConfig: {
    privateRoute: ['/api/admin'],
    public: {
      appName: 'moelian',
      umamiWebsiteId: '',
      siteUrl:
        process.env.NUXT_PUBLIC_SITE_URL && process.env.NUXT_PUBLIC_SITE_URL.length > 0
          ? process.env.NUXT_PUBLIC_SITE_URL
          : 'https://moelian.longlian.online',
      defaultAvatar: 'https://storage.moelian.longlian.online/Default/Avatar',
      defaultCover: 'https://storage.moelian.longlian.online/Default/Cover',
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
    // 匹配所有以 /admin/ 开头的路由,关闭ssr
    '/admin/**': { ssr: false },
    //  关闭 /login 路径的 SSR
    '/login': { ssr: false },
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
    // nuxt-auth-utils@0.6.2 的 session.{client,server}.d.ts 导出 default: any，
    // 会导致 .nuxt/types/plugins.d.ts 的 NuxtAppInjections 交叉类型坍缩为 any。
    // 在此拦截 any 成员，避免污染 $tip / $pinia / $router 等插件注入类型。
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
