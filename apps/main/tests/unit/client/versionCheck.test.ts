import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createVersionChecker,
  parseVersionBuildId,
  shouldReloadForNavigation,
  VERSION_ENDPOINT,
  VISIBILITY_CHECK_COOLDOWN_MS,
} from '~/lib/version-check';

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('version-check', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('parseVersionBuildId 仅接受非空字符串 buildId', () => {
    expect(parseVersionBuildId({ buildId: ' build-2 ' })).toBe('build-2');
    expect(parseVersionBuildId({ buildId: '   ' })).toBeNull();
    expect(parseVersionBuildId({ buildId: 123 })).toBeNull();
    expect(parseVersionBuildId(null)).toBeNull();
    expect(parseVersionBuildId(['build-2'])).toBeNull();
  });

  it('shouldReloadForNavigation 仅在跨路径导航时触发整页刷新', () => {
    expect(shouldReloadForNavigation('/manga/chapter/2', '/manga/chapter/1')).toBe(true);
    expect(shouldReloadForNavigation('/manga', '/manga')).toBe(false);
  });

  it('遵守冷却窗口，并在检测到新 buildId 后立即停止后续请求', async () => {
    let now = 1_000_000;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-1', version: '0.3.0' }))
      .mockResolvedValueOnce(jsonResponse({ buildId: 'build-2', version: '0.3.1' }));
    const onUpdateDetected = vi.fn<(remoteBuildId: string) => void>();

    const checker = createVersionChecker({
      currentBuildId: 'build-1',
      fetchImpl: fetchMock,
      now: () => now,
      onUpdateDetected,
    });

    // 首屏刚加载处于冷却期内，不发请求。
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    // 超过冷却期，返回同版本：不触发更新。
    now += VISIBILITY_CHECK_COOLDOWN_MS;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
    expect(checker.hasUpdate()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl).toBe(VERSION_ENDPOINT);
    expect(requestInit).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
    });

    // 冷却期内再次触发：跳过请求。
    now += 10_000;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 再次超过冷却期，返回新版本：标记更新并回调，之后不再发起请求。
    now += VISIBILITY_CHECK_COOLDOWN_MS;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(true);
    expect(checker.hasUpdate()).toBe(true);
    expect(onUpdateDetected).toHaveBeenCalledTimes(1);
    expect(onUpdateDetected).toHaveBeenCalledWith('build-2');

    now += VISIBILITY_CHECK_COOLDOWN_MS * 10;
    expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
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
      .mockRejectedValueOnce(new TypeError('network down'));

    const checker = createVersionChecker({
      currentBuildId: 'build-1',
      fetchImpl: fetchMock,
      now: () => now,
    });

    for (let step = 0; step < 3; step += 1) {
      now += VISIBILITY_CHECK_COOLDOWN_MS;
      expect(await checker.check(VISIBILITY_CHECK_COOLDOWN_MS)).toBe(false);
      expect(checker.hasUpdate()).toBe(false);
    }

    vi.useFakeTimers();
    const abortFetch = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );

    const timeoutChecker = createVersionChecker({
      currentBuildId: 'build-1',
      timeoutMs: 1_000,
      fetchImpl: abortFetch,
      now: () => Date.now(),
    });
    vi.advanceTimersByTime(VISIBILITY_CHECK_COOLDOWN_MS);
    const pending = timeoutChecker.check(VISIBILITY_CHECK_COOLDOWN_MS);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toBe(false);
    expect(timeoutChecker.hasUpdate()).toBe(false);
  });
});
