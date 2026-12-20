// @vitest-environment happy-dom
import { ORPCError } from '@orpc/client';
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
      upsert:
        vi.fn<
          (
            input?: unknown,
            options?: { signal?: AbortSignal; context?: { keepalive?: boolean } },
          ) => Promise<UserReadingProgressSummary>
        >(),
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

const USER_B: UserProfile = {
  id: 22,
  nickname: '读者乙',
  email: 'b@example.com',
};

const SAMPLE_WORK = {
  id: 10,
  title: '雪国铁道旅人',
  author: '北川',
  contentType: 'Manga' as const,
  serialStatus: 'Serializing' as const,
  coverUrl: null,
  publishedChapterCount: 12,
  lastChapterPublishedAt: '2026-12-16T08:00:00.000Z',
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

  it('规范化进度与收藏实体表在 fetchHistory 后不伪造收藏态，resetState 彻底清空', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.history.list.mockResolvedValueOnce({
      total: 1,
      items: [{ work: SAMPLE_WORK, readingProgress: SAMPLE_PROGRESS }],
    });

    expect(store.historyLoaded).toBe(false);
    await store.fetchHistory(1);
    expect(store.historyLoaded).toBe(true);
    expect(store.getCachedProgress(10)).toEqual(SAMPLE_PROGRESS);
    expect(store.hasCachedProgress(10)).toBe(true);
    expect(store.hasShelfStatus(10)).toBe(false);
    expect(store.isInShelf(10)).toBe(false);
    expect(store.getCachedProgress(99)).toBeNull();

    const refetch = deferred<UserHistoryListOutput>();
    apiMock.history.list.mockReturnValueOnce(refetch.promise);
    const refetchTask = store.fetchHistory(1);
    expect(store.historyLoading).toBe(true);
    expect(store.historyLoaded).toBe(true);
    expect(store.historyItems).toHaveLength(1);
    refetch.resolve({ total: 1, items: [{ work: SAMPLE_WORK, readingProgress: SAMPLE_PROGRESS }] });
    await refetchTask;

    store.resetState();
    expect(store.historyLoaded).toBe(false);
    expect(store.shelfLoaded).toBe(false);
    expect(store.getCachedProgress(10)).toBeNull();
    expect(store.hasCachedProgress(10)).toBe(false);
    expect(store.historyItems).toEqual([]);
  });

  it('upsertHistory 取消待防抖任务，到期后不再发送旧快照', async () => {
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
    await vi.advanceTimersByTimeAsync(3000);

    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    const [callInput, callOptions] = apiMock.history.upsert.mock.calls[0] ?? [];
    expect(callInput).toEqual({ params: { workId: 10 }, body: latestPayload });
    expect(callOptions?.signal).toBeInstanceOf(AbortSignal);
  });

  it('fetchWorkState 独立合并收藏态与进度代次，且两次重叠 fetchWorkState 乱序不回退', async () => {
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
      readingProgress: SAMPLE_PROGRESS,
    });
    const fetchResult = await fetchTask;

    expect(fetchResult).toEqual({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-17T02:00:00.000Z',
      readingProgress: SAMPLE_PROGRESS,
    });
    expect(store.isInShelf(10)).toBe(true);
    expect(store.getCachedProgress(10)).toEqual(SAMPLE_PROGRESS);

    const oldOverlap = deferred<UserWorkShelfState>();
    const newOverlap = deferred<UserWorkShelfState>();
    apiMock.shelf.getWorkState
      .mockReturnValueOnce(oldOverlap.promise)
      .mockReturnValueOnce(newOverlap.promise);

    const newerProgress: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 14, totalPages: 20 },
      lastReadAt: '2026-12-17T05:00:00.000Z',
    };
    const pOld = store.fetchWorkState(10);
    const pNew = store.fetchWorkState(10);
    newOverlap.resolve({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-17T02:00:00.000Z',
      readingProgress: newerProgress,
    });
    await pNew;

    oldOverlap.resolve({
      workId: 10,
      inShelf: false,
      savedAt: null,
      readingProgress: SAMPLE_PROGRESS,
    });
    expect(await pOld).toBeNull();
    expect(store.isInShelf(10)).toBe(true);
    expect(store.getCachedProgress(10)).toEqual(newerProgress);
  });

  it('fetchShelf 分页代次忽略旧响应，删空归零时回退第 1 页', async () => {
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

    apiMock.shelf.list.mockResolvedValueOnce({ items: [], total: 0 });
    await store.fetchShelf(2);
    expect(store.shelfPage).toBe(1);
    expect(store.shelfTotal).toBe(0);

    apiMock.shelf.batchRemove.mockResolvedValueOnce({ removedCount: 1 });
    apiMock.shelf.list.mockResolvedValueOnce({ items: [], total: 20 });
    await store.batchRemoveShelf([10]);
    expect(apiMock.shelf.list).toHaveBeenLastCalledWith({
      query: { page: 1, limit: 20, contentType: undefined, sort: 'SAVED_AT' },
    });
    expect(store.shelfPage).toBe(1);
    expect(store.shelfTotal).toBe(20);
  });

  it('toggleShelf 与 removeFromShelf 同步书架列表并保留阅读历史', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.shelf.list.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          work: SAMPLE_WORK,
          savedAt: '2026-12-16T00:00:00.000Z',
          readingProgress: SAMPLE_PROGRESS,
          hasNewChapter: false,
        },
      ],
    });
    await store.fetchShelf(1);
    expect(store.isInShelf(10)).toBe(true);

    apiMock.shelf.remove.mockResolvedValueOnce();
    const afterRemove = await store.toggleShelf(10);
    expect(afterRemove).toBe(false);
    expect(store.isInShelf(10)).toBe(false);
    expect(store.shelfItems).toEqual([]);
    expect(store.shelfTotal).toBe(0);
    expect(store.getCachedProgress(10)).toEqual(SAMPLE_PROGRESS);

    apiMock.shelf.add.mockResolvedValueOnce({ workId: 10, savedAt: '2026-12-17T06:00:00.000Z' });
    const afterAdd = await store.toggleShelf(10);
    expect(afterAdd).toBe(true);
    expect(store.isInShelf(10)).toBe(true);
  });

  it('batchRemoveHistory 取消待防抖任务、清除进度与红点并保留书架收藏', async () => {
    vi.useFakeTimers();
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.shelf.list.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          work: { ...SAMPLE_WORK, lastChapterPublishedAt: '2026-12-17T02:00:00.000Z' },
          savedAt: '2026-12-16T00:00:00.000Z',
          readingProgress: SAMPLE_PROGRESS,
          hasNewChapter: true,
        },
      ],
    });
    await store.fetchShelf(1);
    expect(store.shelfItems[0]?.hasNewChapter).toBe(true);

    store.scheduleHistorySync(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 9, totalPages: 20 },
    });

    apiMock.history.batchRemove.mockResolvedValueOnce({ removedCount: 1 });
    apiMock.history.list.mockResolvedValueOnce({ items: [], total: 0 });
    const removed = await store.batchRemoveHistory([10]);
    expect(removed).toBe(1);
    expect(store.isInShelf(10)).toBe(true);
    expect(store.getCachedProgress(10)).toBeNull();
    expect(store.shelfItems[0]?.readingProgress).toBeNull();
    expect(store.shelfItems[0]?.hasNewChapter).toBe(false);

    await vi.advanceTimersByTimeAsync(3000);
    expect(apiMock.history.upsert).not.toHaveBeenCalled();
  });

  it('upsertHistory 单作品串行合并、keepalive 中止旧在途请求且不乱序回退缓存', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.shelf.list.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          work: { ...SAMPLE_WORK, lastChapterPublishedAt: '2026-12-17T00:30:00.000Z' },
          savedAt: '2026-12-16T00:00:00.000Z',
          readingProgress: null,
          hasNewChapter: false,
        },
      ],
    });
    await store.fetchShelf(1);

    const req1 = deferred<UserReadingProgressSummary>();
    const req3 = deferred<UserReadingProgressSummary>();
    apiMock.history.upsert.mockReturnValueOnce(req1.promise).mockReturnValueOnce(req3.promise);

    const p1 = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 3, totalPages: 20 },
    });
    const p2 = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 7, totalPages: 20 },
    });
    const p3 = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 11, totalPages: 20 },
    });

    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    req1.resolve({ ...SAMPLE_PROGRESS, position: { kind: 'manga', pageIndex: 3, totalPages: 20 } });
    await p1;
    expect(store.getCachedProgress(10)).toBeNull();

    const summary11: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 11, totalPages: 20 },
      lastReadAt: '2026-12-17T03:00:00.000Z',
    };
    req3.resolve(summary11);
    await Promise.all([p2, p3]);
    expect(store.getCachedProgress(10)).toEqual(summary11);
    expect(store.shelfItems[0]?.readingProgress).toEqual(summary11);
    expect(store.shelfItems[0]?.hasNewChapter).toBe(false);

    let capturedSignal: AbortSignal | undefined;
    const slowReq = deferred<UserReadingProgressSummary>();
    const fastKeepalive = deferred<UserReadingProgressSummary>();
    apiMock.history.upsert
      .mockImplementationOnce((_input, opts) => {
        capturedSignal = opts?.signal;
        return slowReq.promise;
      })
      .mockReturnValueOnce(fastKeepalive.promise);

    const slowTask = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 3, totalPages: 20 },
    });
    const keepaliveTask = store.upsertHistory(
      10,
      { chapterId: 101, position: { kind: 'manga', pageIndex: 12, totalPages: 20 } },
      { keepalive: true },
    );

    expect(capturedSignal?.aborted).toBe(true);
    expect(apiMock.history.upsert).toHaveBeenLastCalledWith(
      {
        params: { workId: 10 },
        body: { chapterId: 101, position: { kind: 'manga', pageIndex: 12, totalPages: 20 } },
      },
      { context: { keepalive: true } },
    );

    const summary12: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 12, totalPages: 20 },
      lastReadAt: '2026-12-17T04:00:00.000Z',
    };
    fastKeepalive.resolve(summary12);
    await keepaliveTask;
    expect(store.getCachedProgress(10)).toEqual(summary12);

    slowReq.resolve({
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 3, totalPages: 20 },
      lastReadAt: '2026-12-17T03:59:00.000Z',
    });
    await slowTask;
    expect(store.getCachedProgress(10)).toEqual(summary12);
  });

  it('切号后旧账号在途写请求结束不会误杀新账号排队写请求，且 mutating 按会话隔离', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    const userAWrite = deferred<UserReadingProgressSummary>();
    const userABatch = deferred<UserRemovedCountOutput>();
    apiMock.history.upsert.mockReturnValueOnce(userAWrite.promise);
    apiMock.shelf.batchRemove.mockReturnValueOnce(userABatch.promise);

    const oldWriteTask = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 2, totalPages: 20 },
    });
    const oldBatchTask = store.batchRemoveShelf([10]);
    expect(store.mutating).toBe(true);

    // 切号为 B：resetState 复位 mutating 并开启新会话
    store.resetState();
    authStore.user = USER_B;
    expect(store.mutating).toBe(false);

    const userBWrite1 = deferred<UserReadingProgressSummary>();
    const userBWrite2 = deferred<UserReadingProgressSummary>();
    const userBBatch = deferred<UserRemovedCountOutput>();
    apiMock.history.upsert
      .mockReturnValueOnce(userBWrite1.promise)
      .mockReturnValueOnce(userBWrite2.promise);
    apiMock.shelf.batchRemove.mockReturnValueOnce(userBBatch.promise);
    apiMock.shelf.list.mockResolvedValueOnce({ items: [], total: 0 });

    const b1 = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 6, totalPages: 20 },
    });
    const b2 = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 9, totalPages: 20 },
    });
    const bBatch = store.batchRemoveShelf([10]);
    expect(store.mutating).toBe(true);

    // 账号 A 的旧在途写请求和旧批量操作迟到结束，绝不能破坏账号 B 的队列或 mutating
    userAWrite.resolve(SAMPLE_PROGRESS);
    userABatch.resolve({ removedCount: 1 });
    await Promise.all([oldWriteTask, oldBatchTask]);
    expect(store.mutating).toBe(true);

    const summaryB9: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 9, totalPages: 20 },
      lastReadAt: '2026-12-17T08:00:00.000Z',
    };
    userBWrite1.resolve({
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 6, totalPages: 20 },
    });
    await b1;
    userBWrite2.resolve(summaryB9);
    expect(await b2).toEqual(summaryB9);
    expect(store.getCachedProgress(10)).toEqual(summaryB9);

    userBBatch.resolve({ removedCount: 1 });
    await bBatch;
    expect(store.mutating).toBe(false);
  });

  it('fetchWorkState 等待在途写入（含 keepalive），并在接口返回 401 时清理本地会话', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    const keepaliveWrite = deferred<UserReadingProgressSummary>();
    const summary9: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 9, totalPages: 20 },
      lastReadAt: '2026-12-17T06:00:00.000Z',
    };
    apiMock.history.upsert.mockReturnValueOnce(keepaliveWrite.promise);
    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: summary9,
    });

    const keepaliveTask = store.upsertHistory(
      10,
      { chapterId: 101, position: { kind: 'manga', pageIndex: 9, totalPages: 20 } },
      { keepalive: true },
    );
    expect(store.hasInFlightHistoryWrite(10)).toBe(true);
    const fetchTask = store.fetchWorkState(10);
    expect(apiMock.shelf.getWorkState).not.toHaveBeenCalled();

    keepaliveWrite.resolve(summary9);
    await Promise.all([keepaliveTask, fetchTask]);
    expect(store.hasInFlightHistoryWrite(10)).toBe(false);
    expect(apiMock.shelf.getWorkState).toHaveBeenCalledTimes(1);
    expect(store.getCachedProgress(10)).toEqual(summary9);

    apiMock.shelf.list.mockRejectedValueOnce(new ORPCError('UNAUTHORIZED'));
    await store.fetchShelf(1);
    expect(authStore.user).toBeNull();
  });
});
