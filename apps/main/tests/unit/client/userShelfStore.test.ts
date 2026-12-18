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

  it('fetchWorkState 独立合并收藏态与进度代次：加载期间加入书架不丢弃云端进度，resetState 仍可拦截', async () => {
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
    expect(store.workStates[10]).toEqual(fetchResult);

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

  it('fetchShelf 分页代次忽略旧响应，返回失效高页码或删空末页时自动回退有效页', async () => {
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

    // 模拟恢复第 2 页时总条数已缩减到 15，自动钳制回第 1 页
    apiMock.shelf.list
      .mockResolvedValueOnce({ items: [], total: 15 })
      .mockResolvedValueOnce({ items: [], total: 15 });
    await store.fetchShelf(2);
    expect(store.shelfPage).toBe(1);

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

  it('fetchHistory 刷新已存在的旧 workStates 缓存，getCachedProgress 返回最新进度，且远端删史后同步失效', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: {
        ...SAMPLE_PROGRESS,
        position: { kind: 'manga', pageIndex: 1, totalPages: 20 },
        lastReadAt: '2026-12-17T01:00:00.000Z',
      },
    });
    await store.fetchWorkState(10);

    const newerProgress: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 12, totalPages: 20 },
      lastReadAt: '2026-12-17T02:00:00.000Z',
    };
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
          readingProgress: newerProgress,
        },
      ],
    });
    await store.fetchHistory(1);

    expect(store.workStates[10]?.readingProgress).toEqual(newerProgress);
    expect(store.getCachedProgress(10)).toEqual(newerProgress);

    // 其他设备清空该作品历史后，重新拉取书架应清除本地旧进度缓存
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
            lastChapterPublishedAt: '2026-12-16T08:00:00.000Z',
          },
          savedAt: '2026-12-16T00:00:00.000Z',
          readingProgress: null,
          hasNewChapter: false,
        },
      ],
    });
    await store.fetchShelf(1);
    expect(store.workStates[10]?.readingProgress).toBeNull();
    expect(store.getCachedProgress(10)).toBeNull();
  });

  it('upsertHistory 单作品串行合并待发进度，且乱序响应不会导致缓存回退', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: null,
    });
    await store.fetchWorkState(10);

    // 1) 同作品并发非 keepalive 写入：串行发出且中间状态被合并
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
    req1.resolve({
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 3, totalPages: 20 },
    });
    await p1;
    // 旧请求返回时已有新写入排队，不应先写入 pageIndex 3
    expect(store.workStates[10]?.readingProgress).toBeNull();

    expect(apiMock.history.upsert).toHaveBeenCalledTimes(2);
    expect(apiMock.history.upsert).toHaveBeenLastCalledWith({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 11, totalPages: 20 } },
    });
    const summary11: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 11, totalPages: 20 },
      lastReadAt: '2026-12-17T03:00:00.000Z',
    };
    req3.resolve(summary11);
    await Promise.all([p2, p3]);
    expect(store.workStates[10]?.readingProgress).toEqual(summary11);

    // 2) keepalive 离页写入先于早先在途请求返回，迟到的旧响应不能回退缓存
    const slowReq = deferred<UserReadingProgressSummary>();
    const fastKeepalive = deferred<UserReadingProgressSummary>();
    apiMock.history.upsert
      .mockReturnValueOnce(slowReq.promise)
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

    const summary12: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 12, totalPages: 20 },
      lastReadAt: '2026-12-17T04:00:00.000Z',
    };
    fastKeepalive.resolve(summary12);
    await keepaliveTask;
    expect(store.workStates[10]?.readingProgress).toEqual(summary12);

    slowReq.resolve({
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 3, totalPages: 20 },
      lastReadAt: '2026-12-17T03:59:00.000Z',
    });
    await slowTask;
    expect(store.workStates[10]?.readingProgress).toEqual(summary12);
  });

  it('返回详情页时 fetchWorkState 等待同作品在途写入完成，且迟到的旧查询不会回退刚落库的进度', async () => {
    const authStore = useUserAuthStore();
    authStore.user = USER_A;
    const store = useUserShelfStore();

    // 1) 非 keepalive 离页写入在途时，fetchWorkState 先等待写入完成再发出 GET
    const unmountWrite = deferred<UserReadingProgressSummary>();
    const summary8: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 8, totalPages: 20 },
      lastReadAt: '2026-12-17T05:00:00.000Z',
    };
    apiMock.history.upsert.mockReturnValueOnce(unmountWrite.promise);
    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: summary8,
    });

    const writeTask = store.upsertHistory(10, {
      chapterId: 101,
      position: { kind: 'manga', pageIndex: 8, totalPages: 20 },
    });
    const fetchTask = store.fetchWorkState(10);

    // 写入尚未完成前，不会提前发出 GET
    expect(apiMock.shelf.getWorkState).not.toHaveBeenCalled();

    unmountWrite.resolve(summary8);
    await Promise.all([writeTask, fetchTask]);
    expect(apiMock.shelf.getWorkState).toHaveBeenCalledTimes(1);
    expect(store.workStates[10]?.readingProgress).toEqual(summary8);

    // 2) keepalive 写入与 GET 并发：即便旧 GET（pageIndex 2）晚于写入（pageIndex 9）返回，也不回退缓存
    const keepaliveWrite = deferred<UserReadingProgressSummary>();
    const staleGet = deferred<UserWorkShelfState>();
    apiMock.history.upsert.mockReturnValueOnce(keepaliveWrite.promise);
    apiMock.shelf.getWorkState.mockReturnValueOnce(staleGet.promise);

    const keepaliveTask = store.upsertHistory(
      10,
      { chapterId: 101, position: { kind: 'manga', pageIndex: 9, totalPages: 20 } },
      { keepalive: true },
    );
    const racingGetTask = store.fetchWorkState(10);

    const summary9: UserReadingProgressSummary = {
      ...SAMPLE_PROGRESS,
      position: { kind: 'manga', pageIndex: 9, totalPages: 20 },
      lastReadAt: '2026-12-17T06:00:00.000Z',
    };
    keepaliveWrite.resolve(summary9);
    await keepaliveTask;
    expect(store.workStates[10]?.readingProgress).toEqual(summary9);

    staleGet.resolve({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: {
        ...SAMPLE_PROGRESS,
        position: { kind: 'manga', pageIndex: 2, totalPages: 20 },
        lastReadAt: '2026-12-17T01:00:00.000Z',
      },
    });
    await racingGetTask;
    expect(store.workStates[10]?.readingProgress).toEqual(summary9);
  });
});
