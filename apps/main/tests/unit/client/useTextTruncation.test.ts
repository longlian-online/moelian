// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';

import { useTextTruncation } from '~/composables/useTextTruncation';

const createDeferred = () => {
  let resolvePromise: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: () => resolvePromise?.(),
  };
};

let cleanupApp: (() => void) | undefined;

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  Reflect.deleteProperty(document, 'fonts');
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useTextTruncation', () => {
  it('按启用状态、容器尺寸与 ResizeObserver 动态计算截断并在禁用或卸载时断开监听', async () => {
    const enabled = ref(false);
    const sourceText = ref('短简介');
    let scrollHeight = 40;
    let clientHeight = 40;
    let truncatedRef: ReturnType<typeof useTextTruncation> | undefined;

    let observerCallback: (() => void) | undefined;
    const observe = vi.fn<() => void>();
    const disconnect = vi.fn<() => void>();
    class MockResizeObserver {
      constructor(callback: () => void) {
        observerCallback = callback;
      }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const app = createApp(
      defineComponent({
        setup() {
          const box = ref<HTMLElement | null>(null);
          truncatedRef = useTextTruncation(
            box,
            () => enabled.value,
            () => sourceText.value,
          );
          return () =>
            h('p', {
              ref: (el) => {
                if (el instanceof HTMLElement) {
                  Object.defineProperty(el, 'scrollHeight', {
                    configurable: true,
                    get: () => scrollHeight,
                  });
                  Object.defineProperty(el, 'clientHeight', {
                    configurable: true,
                    get: () => clientHeight,
                  });
                  box.value = el;
                }
              },
            });
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();

    await nextTick();
    expect(truncatedRef?.value).toBe(false);
    expect(observe).not.toHaveBeenCalled();

    enabled.value = true;
    await nextTick();
    expect(observe).toHaveBeenCalledTimes(1);
    expect(truncatedRef?.value).toBe(false);

    scrollHeight = 120;
    clientHeight = 64;
    observerCallback?.();
    expect(truncatedRef?.value).toBe(true);

    enabled.value = false;
    await nextTick();
    expect(truncatedRef?.value).toBe(false);
    expect(disconnect).toHaveBeenCalledTimes(1);

    enabled.value = true;
    sourceText.value = '切换文本后重新测量';
    await nextTick();
    expect(observe).toHaveBeenCalledTimes(2);

    app.unmount();
    cleanupApp = undefined;
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it('字体加载完成后补测截断，卸载后忽略过期字体回调', async () => {
    const fontsReady = createDeferred();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: fontsReady.promise },
    });

    const enabled = ref(true);
    let scrollHeight = 60;
    const clientHeight = 60;
    let truncatedRef: ReturnType<typeof useTextTruncation> | undefined;

    const mountHost = () => {
      const app = createApp(
        defineComponent({
          setup() {
            const box = ref<HTMLElement | null>(null);
            truncatedRef = useTextTruncation(
              box,
              () => enabled.value,
              () => '简介内容',
            );
            return () =>
              h('p', {
                ref: (el) => {
                  if (el instanceof HTMLElement) {
                    Object.defineProperty(el, 'scrollHeight', {
                      configurable: true,
                      get: () => scrollHeight,
                    });
                    Object.defineProperty(el, 'clientHeight', {
                      configurable: true,
                      get: () => clientHeight,
                    });
                    box.value = el;
                  }
                },
              });
          },
        }),
      );
      const host = document.createElement('div');
      document.body.append(host);
      app.mount(host);
      return app;
    };

    const app = mountHost();
    cleanupApp = () => app.unmount();
    await nextTick();
    expect(truncatedRef?.value).toBe(false);

    scrollHeight = 110;
    fontsReady.resolve();
    await fontsReady.promise;
    await nextTick();
    expect(truncatedRef?.value).toBe(true);

    app.unmount();
    cleanupApp = undefined;

    const staleFonts = createDeferred();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: staleFonts.promise },
    });
    scrollHeight = 60;
    const secondApp = mountHost();
    await nextTick();
    expect(truncatedRef?.value).toBe(false);

    secondApp.unmount();
    scrollHeight = 120;
    staleFonts.resolve();
    await staleFonts.promise;
    await nextTick();
    expect(truncatedRef?.value).toBe(false);
  });
});
