import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isReadonly, ref } from 'vue';
import type { Ref } from 'vue';

import {
  syncSafariBook3dWorkaround,
  useSafariBook3dWorkaround,
} from '~/composables/useSafariBook3dWorkaround';

const nuxt = vi.hoisted(() => ({
  useState: vi.fn<(key: string, init: () => boolean) => Ref<boolean>>(),
  tryUseNuxtApp: vi.fn<() => { payload: { serverRendered?: boolean } } | null>(),
}));
vi.mock('#app/composables/state', () => ({ useState: nuxt.useState }));
vi.mock('#app/nuxt', () => ({ tryUseNuxtApp: nuxt.tryUseNuxtApp }));

const mobileSafari = (version = '27.2') =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;
const desktopSafari =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';

let payloadState: Map<string, Ref<boolean>>;

beforeEach(() => {
  payloadState = new Map();
  vi.stubGlobal('navigator', undefined);
  nuxt.tryUseNuxtApp.mockReset().mockReturnValue({ payload: { serverRendered: false } });
  nuxt.useState.mockReset().mockImplementation((key: string, init: () => boolean) => {
    let state = payloadState.get(key);
    if (!state) {
      state = ref(init());
      payloadState.set(key, state);
    }
    return state;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Safari Book3D 临时补丁范围', () => {
  it.each(['27', '27.0', '27.0.1', '27.1', '27.2', '27.2.1'])(
    '启用 Mobile Safari %s',
    (version) => {
      vi.stubGlobal('navigator', { userAgent: mobileSafari(version) });
      expect(useSafariBook3dWorkaround().value).toBe(true);
    },
  );

  it.each(['18.7', '26.6', '26.6.1', '27.3', '27.10', '28.0', 'invalid'])(
    '不启用策略范围之外或不可解析的版本 %s',
    (version) => {
      vi.stubGlobal('navigator', { userAgent: mobileSafari(version) });
      expect(useSafariBook3dWorkaround().value).toBe(false);
    },
  );

  it.each([
    desktopSafari,
    `${mobileSafari()} CriOS/140.0`,
    `${mobileSafari()} FxiOS/140.0`,
    `${mobileSafari()} EdgiOS/140.0`,
  ])('不启用非目标浏览器：%s', (userAgent) => {
    vi.stubGlobal('navigator', { userAgent });
    expect(useSafariBook3dWorkaround().value).toBe(false);
  });
});

describe('Safari Book3D 状态初始化与水合同步', () => {
  it('SSR 水合阶段初值恒定为 false，不读取 navigator，待水合结束后由 syncSafariBook3dWorkaround 激活', () => {
    nuxt.tryUseNuxtApp.mockReturnValue({ payload: { serverRendered: true } });
    const readUserAgent = vi.fn<() => string>(() => mobileSafari());
    vi.stubGlobal('navigator', {
      get userAgent() {
        return readUserAgent();
      },
    });

    const enabled = useSafariBook3dWorkaround();
    expect(isReadonly(enabled)).toBe(true);
    expect(enabled.value).toBe(false);
    expect(readUserAgent).not.toHaveBeenCalled();

    syncSafariBook3dWorkaround();
    expect(enabled.value).toBe(true);
    expect(readUserAgent).toHaveBeenCalledTimes(1);
  });

  it('无 navigator 时默认关闭', () => {
    expect(useSafariBook3dWorkaround().value).toBe(false);
  });

  it.each([true, false])('水合复用已有的 %s 状态，不重复读取 navigator', (initial) => {
    payloadState.set('safari-book3d-workaround', ref(initial));
    const readUserAgent = vi.fn<() => string>(() => mobileSafari());
    vi.stubGlobal('navigator', {
      get userAgent() {
        return readUserAgent();
      },
    });

    expect(useSafariBook3dWorkaround().value).toBe(initial);
    expect(readUserAgent).not.toHaveBeenCalled();
  });
});
