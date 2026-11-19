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
	},
	modules: [
		// "@nuxt/test-utils/module",
		'@nuxt/eslint',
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
		process.env.VITEST || process.env.NODE_ENV === 'test'
			? '@nuxt/test-utils/module'
			: null,
	],
	imports: {},
	alias: {},
	nitro: {
		externals: {
			inline: [/[\\/]observability[\\/]/],
		},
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
				'.prisma/client/index-browser':
					'./node_modules/.prisma/client/index-browser.js',
				'.prisma': './node_modules/.prisma',
			},
		},
	},

	runtimeConfig: {
		privateRoute: ['/api/admin'],
		emailCodeSecret: process.env.NUXT_EMAIL_CODE_SECRET || '',
		redisUrl: process.env.NUXT_REDIS_URL || '',
		readerPassword: {
			windowSeconds: Number(process.env.NUXT_READER_PASSWORD_WINDOW_SECONDS || 900),
			maxAttempts: Number(process.env.NUXT_READER_PASSWORD_MAX_ATTEMPTS || 5),
			lockSeconds: Number(process.env.NUXT_READER_PASSWORD_LOCK_SECONDS || 900),
		},
		emailCode: {
			codeTtlSeconds: Number(process.env.NUXT_EMAIL_CODE_TTL_SECONDS || 600),
			cooldownSeconds: Number(process.env.NUXT_EMAIL_CODE_COOLDOWN_SECONDS || 60),
			dailyLimit: Number(process.env.NUXT_EMAIL_CODE_DAILY_LIMIT || 10),
		},
		smtp: {
			host: process.env.NUXT_SMTP_HOST || '',
			port: Number(process.env.NUXT_SMTP_PORT || 465),
			secure: process.env.NUXT_SMTP_SECURE === 'true',
			user: process.env.NUXT_SMTP_USER || '',
			password: process.env.NUXT_SMTP_PASSWORD || '',
			from: process.env.NUXT_SMTP_FROM || '',
		},
		public: {
			appName: 'moelian',
			umamiWebsiteId: '',
			siteUrl:
				process.env.NUXT_PUBLIC_SITE_URL || 'https://moelian.longlian.online',
			logoUrl: 'https://storage.moelian.longlian.online/Public/logo.png',
			defaultAvatar: 'https://storage.moelian.longlian.online/Default/Avatar',
			defaultCover: 'https://storage.moelian.longlian.online/Default/Cover',
		},
		storage: {
			cos: {
				readOnly: process.env.NUXT_STORAGE_COS_READ_ONLY === 'true',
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
});
