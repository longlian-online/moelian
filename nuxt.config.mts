import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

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
      exclude: [
        '../lint/**/*',
        '../observability/**/*',
        '../oxfmt.config.mts',
        '../oxlint.config.mts',
        '../tests/integration/**/*',
        '../tests/smoke/**/*',
        '../tests/unit/server/**/*',
        '../vitest.config.mts',
      ],
    },
    nodeTsConfig: {
      compilerOptions: {
        allowImportingTsExtensions: true,
      },
      include: [
        '../lint/**/*',
        '../observability/**/*',
        '../oxfmt.config.mts',
        '../oxlint.config.mts',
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
  },
  modules: [
    // "@nuxt/test-utils/module",
    'nuxt-auth-utils',
    '@pinia/nuxt',
    [
      'vuetify-nuxt-module',
      {
        vuetifyOptions: {
          theme: {
            defaultTheme: 'light',
            themes: {
              dark: {},
              light: {},
            },
          },
        },
        // 配置图标
        icons: {
          defaultSet: 'mdi', // 指定默认使用 mdi
          sets: {
            mdi: 'mdi', // 这里告诉 Vuetify 'mdi' 指的是 CSS 类名模式 (mdi-*)
          },
        },
      },
    ],
    process.env.VITEST || process.env.NODE_ENV === 'test' ? '@nuxt/test-utils/module' : null,
  ],
  imports: {},
  alias: {},
  nitro: {
    experimental: {
      asyncContext: true,
      tasks: true,
    },
    scheduledTasks: {
      '0 0 1 * * ?': ['resource_clean'],
    },
  },
  serverDir: 'server',
  css: [
    '@mdi/font/css/materialdesignicons.min.css', // 引用本地安装的包
    'vuetify/lib/styles/main.sass',
  ],
  build: {
    transpile: ['vuetify'],
  },
  vite: {
    vue: {},
    resolve: {
      alias: {
        '.prisma/client/index-browser': './node_modules/.prisma/client/index-browser.js',
        '.prisma': './node_modules/.prisma',
      },
    },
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
      logoUrl: 'https://storage.moelian.longlian.online/Public/logo.png',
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
    // Nuxt 4.6 移除了对仅有 .d.ts 的 .mjs 插件路径改写，导致 vuetify-nuxt-module 的 .mjs 插件解析为 any，
    // 进而将 .nuxt/types/plugins.d.ts 的 NuxtAppInjections 交叉类型整体坍缩为 any。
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
          const typesDir = resolve(ctx.nuxt.options.buildDir, 'types');
          return content
            .replace(
              'type InjectionType<A extends Plugin> = A extends {default: Plugin<infer T>} ? Decorate<T> : unknown',
              'type InjectionType<A> = 0 extends 1 & A ? unknown : A extends {default: Plugin<infer T>} ? (0 extends 1 & T ? unknown : Decorate<T>) : unknown',
            )
            .replaceAll(/import\("([^"]+)\.mjs"\)/g, (match, specifier: string) =>
              existsSync(resolve(typesDir, `${specifier}.d.ts`)) ? `import("${specifier}")` : match,
            );
        },
      };
    },
  },
});
