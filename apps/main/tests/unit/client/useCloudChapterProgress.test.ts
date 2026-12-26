// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';

import type {
  UserProfile,
  UserReadingProgressSummary,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import { useCloudChapterProgress } from '~/composables/useCloudChapterProgress';
import { useUserAuthStore } from '~/stores/user-auth';
import { useUserShelfStore } from '~/stores/user-shelf';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    shelf: {
      getWorkState: vi.fn<(input?: unknown) => Promise<UserWorkShelfState>>(),
    },
    history: {
      upsert:
        vi.fn<
          (
            input?: unknown,
            options?: { signal?: AbortSignal; context?: { keepalive?: boolean } },
          ) => Promise<UserReadingProgressSummary>
        >(),
    },
  },
}));

vi.mock('~/composables/useUserApi', () => ({
  useUserApi: () => apiMock,
}));

vi.mock('~/lib/account/auth-channel', () => ({
  createUserAuthChannel: () => ({
    notify: () => {},
    subscribe: () => () => {},
    close: () => {},
  }),
}));

const USER_A: UserProfile = { id: 1, nickname: '读者甲', email: 'a@example.com' };
const USER_B: UserProfile = { id: 2, nickname: '读者乙', email: 'b@example.com' };

const makeMangaSummary = (
  chapterId: number,
  pageIndex: number,
  lastReadAt = '2026-12-17T01:00:00.000Z',
): UserReadingProgressSummary => ({
  chapterId,
  chapterTitle: `第${chapterId}话`,
  chapterIndex: 1,
  chapterAvailable: true,
  position: { kind: 'manga', pageIndex, totalPages: 20 },
  lastReadAt,
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
  await nextTick();
};

let cleanup: (() => void) | undefined;

const mountReader = () => {
  const workId = ref<number | null>(10);
  const chapterId = ref(101);
  const loadedChapterId = ref<number | null>(101);
  const contentReady = ref(true);
  const pageIndex = ref(0);
  let markUserProgress!: () => void;

  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({
    setup() {
      const result = useCloudChapterProgress({
        kind: 'manga',
        workId,
        chapterId,
        loadedChapterId,
        contentReady,
        readCurrentPosition: () => ({
          kind: 'manga',
          pageIndex: pageIndex.value,
          totalPages: 20,
        }),
        restorePosition: (position) => {
          pageIndex.value = position.pageIndex;
        },
        resetLocalPosition: () => {
          pageIndex.value = 0;
        },
      });
      markUserProgress = result.markUserProgress;
      return () => h('div');
    },
  });
  app.mount(host);
  cleanup = () => {
    app.unmount();
    host.remove();
  };

  return {
    workId,
    chapterId,
    loadedChapterId,
    contentReady,
    pageIndex,
    turnTo: (nextPage: number) => {
      pageIndex.value = nextPage;
      markUserProgress();
    },
    unmount: () => {
      cleanup?.();
      cleanup = undefined;
    },
  };
};

const expectLastRegularUpsert = (expected: {
  params: { workId: number };
  body: {
    chapterId: number;
    position: { kind: 'manga'; pageIndex: number; totalPages: number };
  };
}) => {
  const [callInput, callOptions] = apiMock.history.upsert.mock.calls.at(-1) ?? [];
  expect(callInput).toEqual(expected);
  expect(callOptions?.signal).toBeInstanceOf(AbortSignal);
};

describe('useCloudChapterProgress', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    vi.useRealTimers();
  });

  it('切换账号时重置旧位置与交互状态，完整恢复新账号云端进度且不把旧进度写入新账号', async () => {
    const authStore = useUserAuthStore();
    const shelfStore = useUserShelfStore();
    authStore.loading = false;
    authStore.hydrated = true;
    authStore.user = USER_A;

    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 2),
    });
    apiMock.history.upsert.mockResolvedValue(makeMangaSummary(101, 14));

    const reader = mountReader();
    await flushMicrotasks();
    expect(reader.pageIndex.value).toBe(2);

    reader.turnTo(14);
    await vi.advanceTimersByTimeAsync(1600);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);

    apiMock.history.upsert.mockClear();
    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: false,
      savedAt: null,
      readingProgress: makeMangaSummary(101, 3),
    });

    shelfStore.resetState();
    authStore.user = USER_B;
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);

    expect(reader.pageIndex.value).toBe(3);
    expect(apiMock.history.upsert).not.toHaveBeenCalled();
  });

  it('静止标签页触发 pagehide/unmount 不重复提交，仅在存在未同步脏进度时以 keepalive 离页保存并支持失败重试', async () => {
    const authStore = useUserAuthStore();
    authStore.loading = false;
    authStore.hydrated = true;
    authStore.user = USER_A;

    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 2),
    });

    const reader = mountReader();
    await flushMicrotasks();
    expect(reader.pageIndex.value).toBe(2);

    window.dispatchEvent(new Event('pagehide'));
    await flushMicrotasks();
    expect(apiMock.history.upsert).not.toHaveBeenCalled();

    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 5));
    reader.turnTo(5);
    await vi.advanceTimersByTimeAsync(1600);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('pagehide'));
    await flushMicrotasks();
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);

    // 首次 pagehide 失败时应恢复脏标，随后 unmount 补发一次
    apiMock.history.upsert
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(makeMangaSummary(101, 6));
    reader.turnTo(6);
    window.dispatchEvent(new Event('pagehide'));
    await flushMicrotasks();
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(2);
    expect(apiMock.history.upsert).toHaveBeenLastCalledWith(
      {
        params: { workId: 10 },
        body: { chapterId: 101, position: { kind: 'manga', pageIndex: 6, totalPages: 20 } },
      },
      { context: { keepalive: true } },
    );

    reader.unmount();
    await flushMicrotasks();
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(3);
    expectLastRegularUpsert({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 6, totalPages: 20 } },
    });
  });

  it('站内切章时先落盘上一章未同步进度，再复位状态加载新章', async () => {
    const authStore = useUserAuthStore();
    authStore.loading = false;
    authStore.hydrated = true;
    authStore.user = USER_A;

    apiMock.shelf.getWorkState
      .mockResolvedValueOnce({
        workId: 10,
        inShelf: true,
        savedAt: '2026-12-16T00:00:00.000Z',
        readingProgress: makeMangaSummary(101, 2),
      })
      .mockResolvedValueOnce({
        workId: 10,
        inShelf: true,
        savedAt: '2026-12-16T00:00:00.000Z',
        readingProgress: makeMangaSummary(101, 7),
      });
    apiMock.history.upsert
      .mockResolvedValueOnce(makeMangaSummary(101, 7))
      .mockResolvedValueOnce(makeMangaSummary(102, 0));

    const reader = mountReader();
    await flushMicrotasks();

    reader.turnTo(7);
    reader.chapterId.value = 102;
    reader.loadedChapterId.value = 102;
    await flushMicrotasks();

    expectLastRegularUpsert({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 7, totalPages: 20 } },
    });
    expect(reader.pageIndex.value).toBe(0);

    await vi.advanceTimersByTimeAsync(1600);
    expectLastRegularUpsert({
      params: { workId: 10 },
      body: { chapterId: 102, position: { kind: 'manga', pageIndex: 0, totalPages: 20 } },
    });
  });

  it('fetchWorkState 失败返回 null 时保持静默，离页不会用第 0 页覆盖云端进度', async () => {
    const authStore = useUserAuthStore();
    authStore.loading = false;
    authStore.hydrated = true;
    authStore.user = USER_A;

    apiMock.shelf.getWorkState.mockRejectedValueOnce(new Error('network error'));

    const reader = mountReader();
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);

    window.dispatchEvent(new Event('pagehide'));
    reader.unmount();
    await flushMicrotasks();

    expect(apiMock.history.upsert).not.toHaveBeenCalled();
  });

  it('切号后新账号进度在其他章节时禁止自动覆盖历史，直到用户实际交互', async () => {
    const authStore = useUserAuthStore();
    const shelfStore = useUserShelfStore();
    authStore.loading = false;
    authStore.hydrated = true;
    authStore.user = USER_A;

    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 2),
    });

    const reader = mountReader();
    await flushMicrotasks();
    expect(reader.pageIndex.value).toBe(2);

    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(105, 9),
    });

    shelfStore.resetState();
    authStore.user = USER_B;
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);

    expect(reader.pageIndex.value).toBe(0);
    expect(apiMock.history.upsert).not.toHaveBeenCalled();

    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 3));
    reader.turnTo(3);
    await vi.advanceTimersByTimeAsync(1600);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    expectLastRegularUpsert({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 3, totalPages: 20 } },
    });
  });

  it('首屏会话恢复完成时保留用户此前已翻页的位置，不跳回第 0 页', async () => {
    const authStore = useUserAuthStore();
    authStore.loading = true;
    authStore.hydrated = false;
    authStore.user = null;

    const reader = mountReader();
    await flushMicrotasks();

    reader.turnTo(4);
    expect(reader.pageIndex.value).toBe(4);

    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 1),
    });
    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 4));

    authStore.user = USER_A;
    authStore.loading = false;
    authStore.hydrated = true;
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(1600);

    expect(reader.pageIndex.value).toBe(4);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    expectLastRegularUpsert({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 4, totalPages: 20 } },
    });
  });

  it('命中旧缓存后若远端已推进则前进，若远端历史已删或已切章则复位第 0 页而不回写旧缓存', async () => {
    const authStore = useUserAuthStore();
    const shelfStore = useUserShelfStore();
    authStore.loading = false;
    authStore.hydrated = true;
    authStore.user = USER_A;

    // 预热缓存为第 6 页
    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 6, '2026-12-17T01:00:00.000Z'),
    });
    await shelfStore.fetchWorkState(10);

    // 场景 1：远端已推进到第 15 页
    let resolveRemote!: (state: UserWorkShelfState) => void;
    apiMock.shelf.getWorkState.mockReturnValueOnce(
      new Promise<UserWorkShelfState>((resolve) => {
        resolveRemote = resolve;
      }),
    );

    const reader = mountReader();
    await flushMicrotasks();
    expect(reader.pageIndex.value).toBe(6);

    resolveRemote({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 15, '2026-12-17T02:00:00.000Z'),
    });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reader.pageIndex.value).toBe(15);
    expect(apiMock.history.upsert).not.toHaveBeenCalled();
    reader.unmount();

    // 场景 2：本地缓存停在第 15 页，但另一设备已删除历史（remoteProgress = null），应复位到第 0 页而非回写第 15 页
    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: null,
    });
    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 0));

    const reader2 = mountReader();
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(1600);
    expect(reader2.pageIndex.value).toBe(0);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    expectLastRegularUpsert({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 0, totalPages: 20 } },
    });
  });
});
