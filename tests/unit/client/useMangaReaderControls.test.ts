// @vitest-environment happy-dom
import { createApp, h, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMangaReaderControls } from '~/composables/useMangaReaderControls';

let dispose: (() => void) | undefined;
afterEach(() => {
	dispose?.();
	vi.restoreAllMocks();
});

describe('漫画菜单与滚动导航', () => {
	it('菜单打开时不被滚动关闭，收起后继续按滚动方向切换导航', () => {
		let y = 100;
		vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
			callback(0);
			return 0;
		});
		vi.stubGlobal('requestAnimationFrame', window.requestAnimationFrame);
		const sheet = ref(true);
		const navbar = ref(true);
		const app = createApp({
			setup() {
				useMangaReaderControls(sheet, ref(true), navbar);
				return () => h('div');
			},
		});
		app.mount(document.createElement('div'));
		dispose = () => {
			app.unmount();
			vi.unstubAllGlobals();
		};
		const scroll = (value: number) => {
			y = value;
			window.dispatchEvent(new Event('scroll'));
		};
		scroll(200);
		expect(sheet.value).toBe(true);
		expect(navbar.value).toBe(true);
		sheet.value = false;
		scroll(230);
		expect(navbar.value).toBe(false);
		scroll(200);
		expect(navbar.value).toBe(true);
		expect(sheet.value).toBe(false);
	});
});
