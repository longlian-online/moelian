import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { APP_VERSION_ENDPOINT, parseVersionBuildId } from '#shared/utils/app-version';
import {
  createVersionChecker,
  isCrossPathNavigation,
  joinBasePath,
  NAVIGATION_CHECK_COOLDOWN_MS,
  setupVersionCheck,
  tryTriggerVersionReload,
  VERSION_RELOAD_STORAGE_KEY,
  VERSION_RELOAD_TTL_MS,
  VISIBILITY_CHECK_COOLDOWN_MS,
} from '~/lib/version-check';
import type {
  VersionCheckDocumentLike,
  VersionCheckRouterLike,
  VersionReloadLocationLike,
} from '~/lib/version-check';

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const createMemoryStorage = (): Pick<Storage, 'getItem' | 'setItem'> => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
};

const createFakeLocation = (
  url = 'https://moelian.longlian.online/manga',
): {
  location: VersionReloadLocationLike;
  assign: ReturnType<typeof vi.fn<(url: string) => void>>;
  reload: ReturnType<typeof vi.fn<() => void>>;
} => {
  const parsed = new URL(url);
  const assign = vi.fn<(nextUrl: string) => void>();
  const reload = vi.fn<() => void>();
  return {
    location: {
      origin: parsed.origin,
      protocol: parsed.protocol,
      pathname: parsed.pathname,
      search: parsed.search,
      assign,
      reload,
    },
    assign,
    reload,
  };
};

describe('version-check', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parseVersionBuildId 仅接受非空字符串 buildId', () => {
    expect(parseVersionBuildId({ buildId: ' build-2 ' })).toBe('build-2');
    expect(parseVersionBuildId({ buildId: '   ' })).toBeNull();
    expect(parseVersionBuildId({ buildId: 123 })).toBeNull();
    expect(parseVersionBuildId(null)).toBeNull();
    expect(parseVersionBuildId(['build-2'])).toBeNull();
  });

  it('isCrossPathNavigation 与 joinBasePath 正确识别跨路径与拼接 baseURL', () => {
    expect(isCrossPathNavigation('/manga/chapter/2', '/manga/chapter/1')).toBe(true);
    expect(isCrossPathNavigation('/manga', '/manga')).toBe(false);
    expect(joinBasePath('/', '/manga/1?tab=chapters#top')).toBe('/manga/1?tab=chapters#top');
    expect(joinBasePath('/app/', '/manga/1')).toBe('/app/manga/1');
    expect(joinBasePath('/app', 'manga/1')).toBe('/app/manga/1');
  });

  it('遵守冷却窗口，并在检测到新 buildId 后立即停止后续请求', async () => {
    let now = 1_000_000;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-1', version: '0.4.0' }))
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-2', version: '0.4.1' }));
    const onUpdateDetected = vi.fn<(remoteBuildId: string) => void>();

    const checker = createVersionChecker({
      currentBuildId: 'build-1',
      fetchImpl: fetchMock,
      now: () => now,
      onUpdateDetected,
    });

    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    now += VISIBILITY_CHECK_COOLDOWN_MS;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
    expect(checker.getPendingBuildId()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl).toBe(APP_VERSION_ENDPOINT);
    expect(requestInit).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
    });

    now += 10_000;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    now += VISIBILITY_CHECK_COOLDOWN_MS;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(true);
    expect(checker.getPendingBuildId()).toBe('build-2');
    expect(onUpdateDetected).toHaveBeenCalledTimes(1);
    expect(onUpdateDetected).toHaveBeenCalledWith('build-2');

    now += VISIBILITY_CHECK_COOLDOWN_MS * 10;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const prefixedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-2', version: '0.4.1' }));
    const prefixedChecker = createVersionChecker({
      currentBuildId: 'build-1',
      baseUrl: '/app/',
      fetchImpl: prefixedFetch,
      now: () => now,
    });
    now += VISIBILITY_CHECK_COOLDOWN_MS;
    expect(await prefixedChecker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(true);
    expect(prefixedFetch.mock.calls[0]?.[0]).toBe('/app/version.json');
  });

  it('并发调用复用到同一在途请求，并在离线或 buildId 为空时跳过', async () => {
    let now = 1_000_000;
    let resolveResponse!: (response: Response) => void;
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolveResponse = resolve;
        }),
    );

    const checker = createVersionChecker({
      currentBuildId: 'build-1',
      fetchImpl: fetchMock,
      now: () => now,
      isOnline: () => true,
    });

    now += VISIBILITY_CHECK_COOLDOWN_MS;
    const first = checker.check(VISIBILITY_CHECK_COOLDOWN_MS);
    const second = checker.check(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveResponse(jsonResponse({ buildId: 'build-2' }));
    expect(await Promise.all([first, second])).toEqual([true, true]);

    const offlineFetch = vi.fn<typeof fetch>();
    const offlineChecker = createVersionChecker({
      currentBuildId: 'build-1',
      fetchImpl: offlineFetch,
      now: () => 2_000_000,
      isOnline: () => false,
    });
    expect(await offlineChecker.check(0)).toBe(false);
    expect(offlineFetch).not.toHaveBeenCalled();

    const emptyBuildChecker = createVersionChecker({
      currentBuildId: '   ',
      fetchImpl: offlineFetch,
      now: () => 2_000_000,
    });
    expect(await emptyBuildChecker.check(0)).toBe(false);
    expect(offlineFetch).not.toHaveBeenCalled();
  });

  it('非 200、非 JSON 响应、网络异常与超时均静默降级', async () => {
    let now = 1_000_000;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response('<html>fallback</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));

    const checker = createVersionChecker({
      currentBuildId: 'build-1',
      fetchImpl: fetchMock,
      now: () => now,
    });

    for (let step = 0; step < 4; step += 1) {
      now += VISIBILITY_CHECK_COOLDOWN_MS;
      expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
      expect(checker.getPendingBuildId()).toBeNull();
    }
  });

  it('tryTriggerVersionReload 按 remoteBuildId 防循环、支持 baseURL 与 popstate + #hash 同文档重载', () => {
    let now = 5_000_000;
    const storage = createMemoryStorage();
    const { location, assign, reload } = createFakeLocation(
      'https://moelian.longlian.online/app/manga/1',
    );

    expect(
      tryTriggerVersionReload({
        remoteBuildId: 'build-2',
        baseUrl: '/app/',
        fullPath: '/manga/2?page=1',
        now: () => now,
        storage,
        location,
      }),
    ).toBe(true);
    expect(assign).toHaveBeenCalledWith('https://moelian.longlian.online/app/manga/2?page=1');
    expect(reload).not.toHaveBeenCalled();
    expect(JSON.parse(storage.getItem(VERSION_RELOAD_STORAGE_KEY) ?? '{}')).toEqual({
      buildId: 'build-2',
      expiresAt: now + VERSION_RELOAD_TTL_MS,
    });

    // 同一 remoteBuildId 冷却期内，即使跳往不同路径也不重复重载。
    now += 30_000;
    expect(
      tryTriggerVersionReload({
        remoteBuildId: 'build-2',
        baseUrl: '/app/',
        fullPath: '/novel/3',
        now: () => now,
        storage,
        location,
      }),
    ).toBe(false);
    expect(assign).toHaveBeenCalledTimes(1);

    // 发现更新的 build-3 或冷却过期时放行；popstate 命中同文档 #hash 时显式 reload。
    const hashEnv = createFakeLocation('https://moelian.longlian.online/manga#top');
    expect(
      tryTriggerVersionReload({
        remoteBuildId: 'build-3',
        baseUrl: '/',
        fullPath: '/manga#top',
        now: () => now,
        storage,
        location: hashEnv.location,
      }),
    ).toBe(true);
    expect(hashEnv.reload).toHaveBeenCalledTimes(1);
    expect(hashEnv.assign).not.toHaveBeenCalled();

    // 拒绝协议外或跨源跳转。
    expect(
      tryTriggerVersionReload({
        remoteBuildId: 'build-4',
        baseUrl: '/',
        fullPath: '//evil.example/phish',
        now: () => now,
        storage,
        location: hashEnv.location,
      }),
    ).toBe(false);
  });

  it('setupVersionCheck 接线覆盖 beforeEach 截断、同路径放行、visibilitychange 触发与检测后解绑', async () => {
    let now = 10_000_000;
    const beforeEachGuards = new Set<Parameters<VersionCheckRouterLike['beforeEach']>[0]>();
    const afterEachHooks = new Set<Parameters<VersionCheckRouterLike['afterEach']>[0]>();
    const visibilityListeners = new Set<() => void>();
    let visibilityState: DocumentVisibilityState = 'hidden';

    const router: VersionCheckRouterLike = {
      beforeEach: (guard) => {
        beforeEachGuards.add(guard);
        return () => {
          beforeEachGuards.delete(guard);
        };
      },
      afterEach: (hook) => {
        afterEachHooks.add(hook);
        return () => {
          afterEachHooks.delete(hook);
        };
      },
    };
    const fakeDocument: VersionCheckDocumentLike = {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (_type, listener) => {
        visibilityListeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        visibilityListeners.delete(listener);
      },
    };

    const storage = createMemoryStorage();
    const { location, assign, reload } = createFakeLocation(
      'https://moelian.longlian.online/manga/chapter/1',
    );
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-1', version: '0.4.0' }))
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-2', version: '0.4.1' }));

    let hydrationCleanup: (() => void) | undefined;
    const dispose = setupVersionCheck({
      currentBuildId: 'build-1',
      baseUrl: '/app/',
      router,
      document: fakeDocument,
      location,
      storage,
      afterHydration: (callback) => {
        hydrationCleanup = callback() ?? undefined;
        return () => {
          hydrationCleanup?.();
          hydrationCleanup = undefined;
        };
      },
      isOnline: () => true,
      fetchImpl: fetchMock,
      now: () => now,
    });

    expect(visibilityListeners.size).toBe(1);
    expect(afterEachHooks.size).toBe(1);

    now += VISIBILITY_CHECK_COOLDOWN_MS;
    visibilityState = 'visible';
    for (const listener of visibilityListeners) listener();
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/app/version.json');
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(visibilityListeners.size).toBe(1);

    // 同路径 query 变化不触发探测。
    now += NAVIGATION_CHECK_COOLDOWN_MS;
    for (const hook of afterEachHooks) {
      hook(
        { path: '/manga/chapter/1', fullPath: '/manga/chapter/1?page=2' },
        { path: '/manga/chapter/1', fullPath: '/manga/chapter/1' },
      );
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 跨路径导航后探测到 build-2，自动解绑 visibilitychange 与 afterEach 监听。
    for (const hook of afterEachHooks) {
      hook(
        { path: '/manga/chapter/2', fullPath: '/manga/chapter/2' },
        { path: '/manga/chapter/1', fullPath: '/manga/chapter/1' },
      );
    }
    await vi.waitFor(() => {
      expect(visibilityListeners.size).toBe(0);
    });
    expect(afterEachHooks.size).toBe(0);

    // 同路径切换放行（返回 undefined），不中断 SPA 状态。
    const [guard] = [...beforeEachGuards];
    expect(
      guard?.(
        { path: '/manga/chapter/1', fullPath: '/manga/chapter/1?page=3' },
        { path: '/manga/chapter/1', fullPath: '/manga/chapter/1' },
      ),
    ).toBeUndefined();
    expect(assign).not.toHaveBeenCalled();

    // 跨路径导航命中新版本：触发整页跳转并挂起守卫，阻止 chunk 加载与组件卸载。
    const pendingResult = guard?.(
      { path: '/manga/chapter/2', fullPath: '/manga/chapter/2' },
      { path: '/manga/chapter/1', fullPath: '/manga/chapter/1' },
    );
    expect(pendingResult).toBeInstanceOf(Promise);
    expect(assign).toHaveBeenCalledWith('https://moelian.longlian.online/app/manga/chapter/2');
    expect(reload).not.toHaveBeenCalled();

    // 冷却期内再次触发跨路径导航：防死循环放行 SPA 导航。
    expect(
      guard?.(
        { path: '/manga/chapter/3', fullPath: '/manga/chapter/3' },
        { path: '/manga/chapter/1', fullPath: '/manga/chapter/1' },
      ),
    ).toBeUndefined();
    expect(assign).toHaveBeenCalledTimes(1);

    dispose();
    expect(beforeEachGuards.size).toBe(0);
  });

  it('真实 vue-router 在 popstate 后退触发整页重载时不会回退历史栈，冷却期内后续跳转正常放行', async () => {
    let now = 20_000_000;
    const history = createMemoryHistory();
    const goSpy = vi.spyOn(history, 'go');
    let popListener:
      | ((
          to: string,
          from: string,
          info: { type: 'pop'; direction: 'back'; delta: number },
        ) => void)
      | undefined;
    const originalListen = history.listen.bind(history);
    vi.spyOn(history, 'listen').mockImplementation((callback) => {
      popListener = callback as typeof popListener;
      return originalListen(callback);
    });

    const DummyPage = { template: '<div />' };
    const router = createRouter({
      history,
      routes: [
        { path: '/manga/1', component: DummyPage },
        { path: '/manga/2', component: DummyPage },
        { path: '/manga/3', component: DummyPage },
      ],
    });
    await router.push('/manga/2');
    await router.isReady();

    let visibilityState: DocumentVisibilityState = 'hidden';
    const visibilityListeners = new Set<() => void>();
    const fakeDocument: VersionCheckDocumentLike = {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (_type, listener) => {
        visibilityListeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        visibilityListeners.delete(listener);
      },
    };
    const storage = createMemoryStorage();
    const { location, assign, reload } = createFakeLocation(
      'https://moelian.longlian.online/manga/1#top',
    );
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-2', version: '0.4.1' }));

    const dispose = setupVersionCheck({
      currentBuildId: 'build-1',
      baseUrl: '/',
      router,
      document: fakeDocument,
      location,
      storage,
      afterHydration: (callback) => callback() ?? (() => {}),
      isOnline: () => true,
      fetchImpl: fetchMock,
      now: () => now,
    });

    now += VISIBILITY_CHECK_COOLDOWN_MS;
    visibilityState = 'visible';
    for (const listener of visibilityListeners) listener();
    await vi.waitFor(() => {
      expect(visibilityListeners.size).toBe(0);
    });

    // 模拟浏览器后退（popstate 先将 location 切到 /manga/1#top，再通知 Vue Router）。
    popListener?.('/manga/1#top', '/manga/2', { type: 'pop', direction: 'back', delta: -1 });
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(reload).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
    expect(goSpy).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe('/manga/2');

    // 若用户取消整页加载并点击其他链接，冷却期内 SPA 导航仍可正常接管。
    await router.push('/manga/3');
    expect(router.currentRoute.value.path).toBe('/manga/3');
    expect(reload).toHaveBeenCalledTimes(1);

    dispose();
  });
});
