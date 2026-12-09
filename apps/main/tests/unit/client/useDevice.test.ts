import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isReadonly, ref } from 'vue';
import type { Ref } from 'vue';

import {
  bindDeviceViewport,
  isMobileUserAgent,
  MOBILE_VIEWPORT_MEDIA_QUERY,
  useDevice,
} from '~/composables/useDevice';

const nuxt = vi.hoisted(() => ({
  useRequestHeaders: vi.fn<(headers: Array<string>) => Record<string, string | undefined>>(),
  useState: vi.fn<(key: string, init: () => boolean) => Ref<boolean>>(),
}));
vi.mock('#app/composables/ssr', () => ({ useRequestHeaders: nuxt.useRequestHeaders }));
vi.mock('#app/composables/state', () => ({ useState: nuxt.useState }));

const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

let payloadState: Map<string, Ref<boolean>>;

beforeEach(() => {
  payloadState = new Map();
  nuxt.useRequestHeaders.mockReset().mockReturnValue({});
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
  it('按 UA 准确识别移动端与桌面端首屏预测值', () => {
    expect(isMobileUserAgent(IPHONE_UA)).toBe(true);
    expect(isMobileUserAgent(DESKTOP_UA)).toBe(false);
    expect(isMobileUserAgent('')).toBe(false);
  });

  it('返回只读响应式 ref，并随 matchMedia 视口变化实时同步', () => {
    let matches = true;
    const listeners = new Set<() => void>();
    const matchMedia = vi.fn<
      (query: string) => {
        readonly matches: boolean;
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

    vi.stubGlobal('navigator', { userAgent: DESKTOP_UA });
    vi.stubGlobal('window', { matchMedia });

    const { isMobile } = useDevice();
    expect(isReadonly(isMobile)).toBe(true);
    expect(isMobile.value).toBe(false);

    const stop = bindDeviceViewport();
    expect(isMobile.value).toBe(true);

    matches = false;
    for (const listener of listeners) listener();
    expect(isMobile.value).toBe(false);

    stop();
    expect(listeners.size).toBe(0);
  });
});
