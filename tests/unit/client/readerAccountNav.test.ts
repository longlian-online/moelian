// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { compileStyle, compileTemplate, parse } from 'vue/compiler-sfc';

const read = (file: string) => readFileSync(resolve(file), 'utf8');
const nav = read('components/layout/BaseNav.vue');
const account = read('components/common/ReaderAuthDialog.vue');
const manga = read('pages/manga/index.vue');
const descriptor = parse(account).descriptor;

afterEach(() => {
	document.head.innerHTML = '';
	document.body.innerHTML = '';
});

test('默认导航在搜索右侧只挂载一个账号弹窗，漫画页不重复挂载', () => {
	expect(nav.match(/<ReaderAuthDialog\b/g)).toHaveLength(1);
	expect(nav.indexOf('<ReaderAuthDialog')).toBeGreaterThan(nav.indexOf('v-if="!compact"\n\t\t\t\t\tclass="journal-search"'));
	expect(manga).not.toContain('ReaderAuthDialog');
	expect(read('layouts/default.vue')).toContain('<BaseNav');
	expect(nav).toContain('alwaysVisible: navActive');
	expect(nav).toContain('searchOpen.value || accountActive.value');
});

test('账号模板有效，按钮有名称和禁用状态，菜单复用原注册表单', () => {
	expect(compileTemplate({ source: descriptor.template!.content, filename: 'ReaderAuthDialog.vue', id: 'account' }).errors).toEqual([]);
	expect(account).toContain('aria-label="登录"');
	expect(account).not.toContain('<v-tabs');
	expect(account).toContain("tab === 'login' ? '注册账号' : '返回登录'");
	expect(account).toContain('d-flex justify-start mt-4');
	expect(account).toContain("if (value) switchTab('login')");
	expect(account).toContain(':disabled="!initialized || busy"');
	expect(account).toContain('v-bind="props"');
	expect(account).toContain('aria-label="账号菜单"');
	expect(account).toContain('title="阅读记录" to="/history"');
	expect(account).toContain('title="收藏" to="/favorites"');
	expect(account).toContain('退出登录');
	expect(account).not.toContain(':title="reader.username"');
	expect(account).toContain('@click="handleLogout"');
	expect(account).toContain('第2步：设置用户名和密码');
	expect(account).toContain('await verifyRegistration(');
	expect(account).toContain('忘记密码');
	expect(account).toContain('找回密码');
	expect(account).toContain('await verifyResetEmail(');
	expect(account).toContain('await resetPassword(');
});

test('长用户名不进入圆形按钮布局，按钮宽高固定且不收缩', () => {
	const style = document.createElement('style');
	style.textContent = descriptor.styles.map(({ content }) => compileStyle({ source: content, filename: 'ReaderAuthDialog.vue', id: 'data-v-account', scoped: true }).code).join('\n');
	document.head.append(style);
	document.body.innerHTML = '<div class="reader-account" data-v-account><button class="reader-account__button" data-v-account>A</button></div>';
	const button = getComputedStyle(document.querySelector('button')!);
	expect(button.width).toBe('44px');
	expect(button.height).toBe('44px');
	expect(button.minWidth).toBe('44px');
	expect(button.borderRadius).toBe('50%');
	expect(getComputedStyle(document.querySelector('.reader-account')!).flexShrink).toBe('0');
	expect(account).toContain('reader.username.slice(0, 1).toUpperCase()');
});
