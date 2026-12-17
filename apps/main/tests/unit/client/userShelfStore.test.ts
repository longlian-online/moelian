// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  UserHistoryListOutput,
  UserProfile,
  UserReadingProgressSummary,
  UserRemovedCountOutput,
  UserShelfAddOutput,
  UserShelfListOutput,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import { useUserAuthStore } from '~/stores/user-auth';
import { useUserShelfStore } from '~/stores/user-shelf';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    shelf: {
      list: vi.fn<(input?: unknown) => Promise<UserShelfListOutput>>(),
      add: vi.fn<(input?: unknown) => Promise<UserShelfAddOutput>>(),
      remove: vi.fn<(input?: unknown) => Promise<void>>(),
      batchRemove: vi.fn<(input?: unknown) => Promise<UserRemovedCountOutput>>(),
      getWorkState: vi.fn<(input?: unknown) => Promise<UserWorkShelfState>>(),
    },
    history: {
      list: vi.fn<(input?: unknown) => Promise<UserHistoryListOutput>>(),
      upsert: vi.fn<(input?: unknown, options?: unknown) => Promise<UserReadingProgressSummary>>(),
      batchRemove: vi.fn<(input?: unknown) => Promise<UserRemovedCountOutput>>(),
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

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const USER_A: UserProfile = {
  id: 11,
  nickname: '读者甲',
  email: 'a@example.com',
};

const SAMPLE_PROGRESS: UserReadingProgressSummary = {
  chapterId: 101,
  chapterTitle: '第1话',
  chapterIndex: 1,
  chapterAvailable: true,
  position: { kind: 'manga', pageIndex: 5, totalPages: 20 },
  lastReadAt: '2026-12-17T01:00:00.000Z',
};

describe('useUserShelfStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('getCachedProgress 优先命中 workStates，其次回退 historyItems 与 shelfItems，登出 resetState 清空', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.history.list.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          work: {
            id: 10,
            title: '雪国铁道旅人',
            author: '北川',
            contentType: 'Manga',
            serialStatus: 'Serializing',
            coverUrl: null,
            publishedChapterCount: 12,
            lastChapterPublishedAt: '2026-12-16T08:00:00.000Z',
          },
          readingProgress: SAMPLE_PROGRESS,
        },
      ],
    });

    await store.fetchHistory(1);
    expect(store.getCachedProgress(10)).toEqual(SAMPLE_PROGRESS);
    expect(store.getCachedProgress(99)).toBeNull();

    store.resetState();
    expect(store.getCachedProgress(10)).toBeNull();
    expect(store.historyItems).toEqual([]);
  });

  it('upsertHistory 取消待防抖任务，后续 flushHistorySync 不重复发送旧快照', async () => {
    vi.useFakeTimers();
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    apiMock.history.upsert.mockResolvedValue(SAMPLE_PROGRESS);

    const store = useUserShelfStore();
    store.scheduleHistorySync(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 1, totalPages: 20 },
    });

    const latestPayload = {
      chapterId: 101,
      position: { kind: 'manga' as const, pageIndex: 9, totalPages: 20 },
    };
    await store.upsertHistory(10, latestPayload);
    store.flushHistorySync(10);
    vi.advanceTimersByTime(3000);

    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    expect(apiMock.history.upsert).toHaveBeenCalledWith({
      params: { workId: 10 },
      body: latestPayload,
    });
  });

  it('fetchWorkState 代次保护防止慢响应覆写刚完成的收藏操作或 resetState', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    const staleState = deferred<UserWorkShelfState>();
    apiMock.shelf.getWorkState.mockReturnValueOnce(staleState.promise);
    apiMock.shelf.add.mockResolvedValueOnce({
      workId: 10,
      savedAt: '2026-12-17T02:00:00.000Z',
    });

    const fetchTask = store.fetchWorkState(10);
    await store.addToShelf(10);

    staleState.resolve({
      workId: 10,
      inShelf: false,
      savedAt: null,
      readingProgress: null,
    });
    const fetchResult = await fetchTask;

    expect(fetchResult).toBeNull();
    expect(store.workStates[10]?.inShelf).toBe(true);

    const beforeLogoutFetch = deferred<UserWorkShelfState>();
    apiMock.shelf.getWorkState.mockReturnValueOnce(beforeLogoutFetch.promise);
    const logoutFetchTask = store.fetchWorkState(20);
    store.resetState();
    beforeLogoutFetch.resolve({
      workId: 20,
      inShelf: true,
      savedAt: '2026-12-17T02:00:00.000Z',
      readingProgress: null,
    });
    expect(await logoutFetchTask).toBeNull();
    expect(store.workStates[20]).toBeUndefined();
  });

  it('fetchShelf 分页代次忽略旧响应，batchRemoveShelf 删空末页时自动回退上一页', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    const page1Pending = deferred<UserShelfListOutput>();
    const page2Pending = deferred<UserShelfListOutput>();
    apiMock.shelf.list
      .mockReturnValueOnce(page1Pending.promise)
      .mockReturnValueOnce(page2Pending.promise);

    const p1 = store.fetchShelf(1);
    const p2 = store.fetchShelf(2);

    page2Pending.resolve({ items: [], total: 21 });
    await p2;
    page1Pending.resolve({ items: [], total: 99 });
    await p1;

    expect(store.shelfPage).toBe(2);
    expect(store.shelfTotal).toBe(21);

    apiMock.shelf.batchRemove.mockResolvedValueOnce({ removedCount: 1 });
    apiMock.shelf.list.mockResolvedValueOnce({ items: [], total: 20 });

    await store.batchRemoveShelf([10]);
    expect(apiMock.shelf.list).toHaveBeenLastCalledWith({
      query: { page: 1, limit: 20, contentType: undefined, sort: 'SAVED_AT' },
    });
    expect(store.shelfPage).toBe(1);
    expect(store.shelfTotal).toBe(20);
  });

  it('upsertHistory 支持 keepalive 透传，继承书架收藏态并同步列表红点且不伪造未收藏状态', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.shelf.list.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          work: {
            id: 10,
            title: '雪国铁道旅人',
            author: '北川',
            contentType: 'Manga',
            serialStatus: 'Serializing',
            coverUrl: null,
            publishedChapterCount: 12,
            lastChapterPublishedAt: '2026-12-17T00:30:00.000Z',
          },
          savedAt: '2026-12-16T00:00:00.000Z',
          readingProgress: null,
          hasNewChapter: true,
        },
      ],
    });
    await store.fetchShelf(1);

    apiMock.history.upsert.mockResolvedValueOnce(SAMPLE_PROGRESS);
    const payload = {
      chapterId: 101,
      position: { kind: 'manga' as const, pageIndex: 5, totalPages: 20 },
    };
    await store.upsertHistory(10, payload, { keepalive: true });

    expect(apiMock.history.upsert).toHaveBeenCalledWith(
      { params: { workId: 10 }, body: payload },
      { context: { keepalive: true } },
    );
    expect(store.workStates[10]).toEqual({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: SAMPLE_PROGRESS,
    });
    expect(store.shelfItems[0]?.readingProgress).toEqual(SAMPLE_PROGRESS);
    expect(store.shelfItems[0]?.hasNewChapter).toBe(false);

    // 仅命中 historyItems 时同步历史缓存，但不伪造 workStates[20].inShelf = false
    apiMock.history.list.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          work: {
            id: 20,
            title: '晴空下的书信',
            author: '林雾',
            contentType: 'Manga',
            serialStatus: 'Completed',
            coverUrl: null,
            publishedChapterCount: 8,
            lastChapterPublishedAt: '2026-12-15T00:00:00.000Z',
          },
          readingProgress: {
            ...SAMPLE_PROGRESS,
            position: { kind: 'manga', pageIndex: 1, totalPages: 20 },
          },
        },
      ],
    });
    await store.fetchHistory(1);
    apiMock.history.upsert.mockResolvedValueOnce(SAMPLE_PROGRESS);
    await store.upsertHistory(20, payload);
    expect(store.workStates[20]).toBeUndefined();
    expect(store.historyItems[0]?.readingProgress).toEqual(SAMPLE_PROGRESS);
  });
});
