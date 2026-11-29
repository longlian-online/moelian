import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isReadonly, ref } from 'vue';
import type { Ref } from 'vue';

import { useSafariBook3dWorkaround } from '~/composables/useSafariBook3dWorkaround';

const nuxt = vi.hoisted(() => ({
  useRequestHeaders: vi.fn<(headers: Array<string>) => Record<string, string | undefined>>(),
  useState: vi.fn<(key: string, init: () => boolean) => Ref<boolean>>(),
}));
vi.mock('#app/composables/ssr', () => ({ useRequestHeaders: nuxt.useRequestHeaders }));
vi.mock('#app/composables/state', () => ({ useState: nuxt.useState }));

const mobileSafari = (version = '27.2') =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;
const desktopSafari =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';

let requestUserAgent: string | undefined;
let payloadState: Map<string, Ref<boolean>>;

beforeEach(() => {
  requestUserAgent = undefined;
  payloadState = new Map();
  vi.stubGlobal('navigator', undefined);
  nuxt.useRequestHeaders.mockReset().mockImplementation((headers) => {
    if (headers.length !== 1 || headers[0] !== 'user-agent') {
      throw new Error(`unexpected requested headers: ${headers.join(',')}`);
    }
    return requestUserAgent === undefined ? {} : { 'user-agent': requestUserAgent };
  });
  // 模拟 Nuxt 的请求级 payload：仅在 key 尚未初始化时调用工厂。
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
      requestUserAgent = mobileSafari(version);
      expect(useSafariBook3dWorkaround().value).toBe(true);
    },
  );

  it.each(['18.7', '26.6', '26.6.1', '27.3', '27.10', '28.0', 'invalid'])(
    '不启用策略范围之外或不可解析的版本 %s',
    (version) => {
      requestUserAgent = mobileSafari(version);
      expect(useSafariBook3dWorkaround().value).toBe(false);
    },
  );

  it.each([
    desktopSafari,
    `${mobileSafari()} CriOS/140.0`,
    `${mobileSafari()} FxiOS/140.0`,
    `${mobileSafari()} EdgiOS/140.0`,
  ])('不启用非目标浏览器：%s', (userAgent) => {
    requestUserAgent = userAgent;
    expect(useSafariBook3dWorkaround().value).toBe(false);
  });
});

describe('Safari Book3D 状态初始化与水合复用', () => {
  it('SSR 使用请求头，即使没有 navigator 也能初始化', () => {
    requestUserAgent = mobileSafari();
    const enabled = useSafariBook3dWorkaround();
    expect(enabled.value).toBe(true);
    expect(isReadonly(enabled)).toBe(true);
    expect(nuxt.useRequestHeaders).toHaveBeenCalledWith(['user-agent']);
    expect(nuxt.useState).toHaveBeenCalledWith('safari-book3d-workaround', expect.any(Function));
  });

  it('SSR 请求头优先于其他环境中的 navigator', () => {
    requestUserAgent = desktopSafari;
    vi.stubGlobal('navigator', { userAgent: mobileSafari() });
    expect(useSafariBook3dWorkaround().value).toBe(false);
  });

  it('纯客户端首次访问使用 navigator.userAgent', () => {
    vi.stubGlobal('navigator', { userAgent: mobileSafari() });
    expect(useSafariBook3dWorkaround().value).toBe(true);
  });

  it('既没有请求头也没有 navigator 时默认关闭', () => {
    expect(useSafariBook3dWorkaround().value).toBe(false);
  });

  it.each([true, false])('水合复用已有的 %s 状态，不重新读取 UA', (initial) => {
    payloadState.set('safari-book3d-workaround', ref(initial));
    const readUserAgent = vi.fn<() => string>(() => mobileSafari());
    vi.stubGlobal('navigator', {
      get userAgent() {
        return readUserAgent();
      },
    });

    expect(useSafariBook3dWorkaround().value).toBe(initial);
    expect(nuxt.useRequestHeaders).not.toHaveBeenCalled();
    expect(readUserAgent).not.toHaveBeenCalled();
  });

  it('书架内多次调用或客户端跳转沿用同一状态', () => {
    requestUserAgent = mobileSafari();
    const first = useSafariBook3dWorkaround();
    requestUserAgent = undefined;
    vi.stubGlobal('navigator', { userAgent: desktopSafari });
    const next = useSafariBook3dWorkaround();
    expect(first.value).toBe(true);
    expect(next.value).toBe(true);
    expect(nuxt.useRequestHeaders).toHaveBeenCalledTimes(1);
    expect(payloadState.size).toBe(1);
  });

  it('不同请求的 payload 独立，不从模块变量共享开关', () => {
    requestUserAgent = mobileSafari();
    const firstRequest = useSafariBook3dWorkaround();
    payloadState = new Map();
    requestUserAgent = desktopSafari;
    const nextRequest = useSafariBook3dWorkaround();
    expect(firstRequest.value).toBe(true);
    expect(nextRequest.value).toBe(false);
  });
});
