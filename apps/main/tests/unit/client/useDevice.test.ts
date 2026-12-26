import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isReadonly, ref } from 'vue';
import type { Ref } from 'vue';

import {
  bindDeviceViewport,
  MOBILE_VIEWPORT_MEDIA_QUERY,
  useDevice,
} from '~/composables/useDevice';

const nuxt = vi.hoisted(() => ({
  useState: vi.fn<(key: string, init: () => boolean) => Ref<boolean>>(),
  tryUseNuxtApp: vi.fn<() => { payload: { serverRendered?: boolean } } | null>(),
}));
vi.mock('#app/composables/state', () => ({ useState: nuxt.useState }));
vi.mock('#app/nuxt', () => ({ tryUseNuxtApp: nuxt.tryUseNuxtApp }));

let payloadState: Map<string, Ref<boolean>>;

const createMatchMediaMock = (initialMatches: boolean) => {
  let matches = initialMatches;
  const listeners = new Set<() => void>();
  const matchMedia = vi.fn<
    (query: string) => {
      matches: boolean;
      addEventListener: (event: string, listener: () => void) => void;
      removeEventListener: (event: string, listener: () => void) => void;
    }
  >((query) => {
    expect(query).toBe(MOBILE_VIEWPORT_MEDIA_QUERY);
    return {
      get matches() {
        return matches;
      },
      addEventListener: (_event: string, listener: () => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_event: string, listener: () => void) => {
        listeners.delete(listener);
      },
    };
  });

  return {
    matchMedia,
    listeners,
    setMatches: (next: boolean) => {
      matches = next;
      for (const listener of listeners) listener();
    },
  };
};

beforeEach(() => {
  payloadState = new Map();
  nuxt.tryUseNuxtApp.mockReset().mockReturnValue({ payload: { serverRendered: true } });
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

describe('useDevice', () => {
  it('SSR 水合初值恒定为 false，不读取 UA，待 bindDeviceViewport 后随 matchMedia 实时同步', () => {
    const media = createMatchMediaMock(true);
    vi.stubGlobal('window', { matchMedia: media.matchMedia });

    const { isMobile } = useDevice();
    expect(isReadonly(isMobile)).toBe(true);
    expect(isMobile.value).toBe(false);
    expect(media.matchMedia).not.toHaveBeenCalled();

    const stop = bindDeviceViewport();
    expect(isMobile.value).toBe(true);

    media.setMatches(false);
    expect(isMobile.value).toBe(false);

    stop();
    expect(media.listeners.size).toBe(0);
  });

  it('无服务端 payload 的纯 CSR 页面首帧直接读取 matchMedia 视口结果', () => {
    nuxt.tryUseNuxtApp.mockReturnValue({ payload: { serverRendered: false } });
    const media = createMatchMediaMock(true);
    vi.stubGlobal('window', { matchMedia: media.matchMedia });

    const { isMobile } = useDevice();
    expect(isMobile.value).toBe(true);
    expect(media.matchMedia).toHaveBeenCalledTimes(1);
  });
});
