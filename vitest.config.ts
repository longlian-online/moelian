import { fileURLToPath } from 'node:url';
import { defineVitestConfig } from '@nuxt/test-utils/config';

export default defineVitestConfig({
	resolve: {
		// Nitro imports HTML as text; Vite needs an explicit raw query.
		alias: {
			'../templates/email-code.html': fileURLToPath(new URL('./server/templates/email-code.html', import.meta.url)) + '?raw',
		},
	},
	test: {
		// 限定测试目录，避免嵌套工作树中的测试使用当前工作区的模块别名。
		dir: './tests',
	},
});
