// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  UserHistoryListOutput,
  UserMergeLocalShelfOutput,
  UserProfile,
  UserReadingProgressSummary,
  UserRemovedCountOutput,
  UserShelfAddOutput,
  UserShelfListOutput,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import { useReadingProgress } from '~/composables/useReadingProgress';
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
      mergeLocal: vi.fn<(input?: unknown) => Promise<UserMergeLocalShelfOutput>>(),
    },
    history: {
      list: vi.fn<(input?: unknown) => Promise<UserHistoryListOutput>>(),
      upsert: vi.fn<(input?: unknown) => Promise<UserReadingProgressSummary>>(),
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
  username: 'reader_a',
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
    localStorage.clear();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('并发 mergeLocalProgressIfNeeded 共用单飞 Promise，成功后认领游客记录，失败后可重试', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;

    const { saveMangaProgress, listGuestProgress, getProgress } = useReadingProgress();
    saveMangaProgress({ workId: 10, chapterId: 101, chapterNo: 1, pageIndex: 3, totalPages: 18 });

    // 首次合并失败后不锁定 mergedForUserId，允许后续重试
    apiMock.shelf.mergeLocal.mockRejectedValueOnce(new Error('network down'));
    const store = useUserShelfStore();
    await store.mergeLocalProgressIfNeeded();
    expect(apiMock.shelf.mergeLocal).toHaveBeenCalledTimes(1);
    expect(listGuestProgress()).toHaveLength(1);

    // 二次并发调用共用同一个 inflight Promise，仅发一次请求且双方都等待完成
    const pending = deferred<UserMergeLocalShelfOutput>();
    apiMock.shelf.mergeLocal.mockReturnValueOnce(pending.promise);

    let secondResolved = false;
    const first = store.mergeLocalProgressIfNeeded();
    const second = (async () => {
      await store.mergeLocalProgressIfNeeded();
      secondResolved = true;
    })();

    await Promise.resolve();
    expect(apiMock.shelf.mergeLocal).toHaveBeenCalledTimes(2);
    expect(secondResolved).toBe(false);

    pending.resolve({ mergedHistoryCount: 1, skippedCount: 0 });
    await Promise.all([first, second]);
    expect(secondResolved).toBe(true);
    expect(listGuestProgress()).toEqual([]);
    expect(getProgress('manga', 101)?.ownerUserId).toBe(USER_A.id);

    // 成功后再次调用直接短路
    await store.mergeLocalProgressIfNeeded();
    expect(apiMock.shelf.mergeLocal).toHaveBeenCalledTimes(2);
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
      clientUpdatedAt: '2026-12-17T00:00:00.000Z',
    });

    const latestPayload = {
      chapterId: 101,
      position: { kind: 'manga' as const, pageIndex: 9, totalPages: 20 },
      clientUpdatedAt: '2026-12-17T00:01:00.000Z',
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

    // 晚到的 fetchWorkState 返回 inShelf: false，必须被丢弃
    staleState.resolve({
      workId: 10,
      inShelf: false,
      savedAt: null,
      readingProgress: null,
    });
    const fetchResult = await fetchTask;

    expect(fetchResult).toBeNull();
    expect(store.workStates[10]?.inShelf).toBe(true);

    // resetState 之后在途请求返回同样被丢弃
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

    // 晚到的第 1 页响应不得覆写第 2 页结果
    expect(store.shelfPage).toBe(2);
    expect(store.shelfTotal).toBe(21);

    // 第 2 页仅剩 1 条，批量删除后应自动回退到第 1 页重新拉取
    apiMock.shelf.batchRemove.mockResolvedValueOnce({ removedCount: 1 });
    apiMock.shelf.list.mockResolvedValueOnce({ items: [], total: 20 });

    await store.batchRemoveShelf([10]);
    expect(apiMock.shelf.list).toHaveBeenLastCalledWith({
      query: { page: 1, limit: 20, contentType: undefined, sort: 'SAVED_AT' },
    });
    expect(store.shelfPage).toBe(1);
    expect(store.shelfTotal).toBe(20);
  });
});
