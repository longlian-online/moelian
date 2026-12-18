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
      upsert: vi.fn<(input?: unknown, options?: unknown) => Promise<UserReadingProgressSummary>>(),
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
  await Promise.resolve();
  await nextTick();
  await Promise.resolve();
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

    // 账号 A 翻到第 14 页
    reader.turnTo(14);
    await vi.advanceTimersByTimeAsync(2000);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);

    // 切号为账号 B（模拟 user-auth.client.ts 清空 Pinia）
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
    await vi.advanceTimersByTimeAsync(3000);

    // B 账号恢复到自己的第 3 页，且绝不会把 A 的第 14 页写进 B
    expect(reader.pageIndex.value).toBe(3);
    expect(apiMock.history.upsert).not.toHaveBeenCalled();
  });

  it('静止标签页触发 pagehide/unmount 不重复提交，仅在存在未同步脏进度时以 keepalive 离页保存', async () => {
    const authStore = useUserAuthStore();
    authStore.loading = false;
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

    // 1) 未翻页直接触发 pagehide：不发任何 PUT，防止旧标签页覆盖其他设备新进度
    window.dispatchEvent(new Event('pagehide'));
    await flushMicrotasks();
    expect(apiMock.history.upsert).not.toHaveBeenCalled();

    // 2) 翻到第 5 页并等待防抖同步落库后，再触发 pagehide 也不重复上报
    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 5));
    reader.turnTo(5);
    await vi.advanceTimersByTimeAsync(2000);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('pagehide'));
    await flushMicrotasks();
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);

    // 3) 翻到第 6 页后立即关闭标签页（未到防抖时间）：应立即以 keepalive: true 上报一次，紧随 unmount 不重复
    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 6));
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
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(2);
  });

  it('fetchWorkState 失败返回 null 时保持静默，离页不会用第 0 页覆盖云端进度', async () => {
    const authStore = useUserAuthStore();
    authStore.loading = false;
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

    // 切号为 B：B 的云端历史停在第 5 章（chapterId: 105），当前旧阅读器停在第 1 章（101）
    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(105, 9),
    });

    shelfStore.resetState();
    authStore.user = USER_B;
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(3000);

    // B 未操作阅读器：绝不能自动将第 1 章第 0 页上报覆盖 B 的第 5 章
    expect(reader.pageIndex.value).toBe(0);
    expect(apiMock.history.upsert).not.toHaveBeenCalled();

    // B 主动翻页后恢复正常上报
    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 3));
    reader.turnTo(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    expect(apiMock.history.upsert).toHaveBeenLastCalledWith({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 3, totalPages: 20 } },
    });
  });

  it('首屏会话恢复完成时保留用户此前已翻页的位置，不跳回第 0 页', async () => {
    const authStore = useUserAuthStore();
    authStore.loading = true;
    authStore.user = null;

    const reader = mountReader();
    await flushMicrotasks();

    // 会话接口尚未返回前用户已翻到第 4 页
    reader.turnTo(4);
    expect(reader.pageIndex.value).toBe(4);

    // 模拟 authStore.refresh() 同轮同步设置 user 与 loading=false
    apiMock.shelf.getWorkState.mockResolvedValueOnce({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 1),
    });
    apiMock.history.upsert.mockResolvedValueOnce(makeMangaSummary(101, 4));

    authStore.user = USER_A;
    authStore.loading = false;
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);

    expect(reader.pageIndex.value).toBe(4);
    expect(apiMock.history.upsert).toHaveBeenCalledTimes(1);
    expect(apiMock.history.upsert).toHaveBeenLastCalledWith({
      params: { workId: 10 },
      body: { chapterId: 101, position: { kind: 'manga', pageIndex: 4, totalPages: 20 } },
    });
  });

  it('命中旧缓存先首屏定位并始终校验远端最新进度，跨设备推进后不以旧缓存覆盖云端', async () => {
    const authStore = useUserAuthStore();
    const shelfStore = useUserShelfStore();
    authStore.loading = false;
    authStore.user = USER_A;

    // 模拟电脑端历史列表旧缓存停在第 6 页
    shelfStore.workStates[10] = {
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 6, '2026-12-17T01:00:00.000Z'),
    };

    // 模拟手机端已推进到第 15 页
    let resolveRemote!: (state: UserWorkShelfState) => void;
    const remotePromise = new Promise<UserWorkShelfState>((resolve) => {
      resolveRemote = resolve;
    });
    apiMock.shelf.getWorkState.mockReturnValueOnce(remotePromise);

    const reader = mountReader();
    await flushMicrotasks();

    // 命中缓存立即首屏定位到第 6 页，同时已发起远端校验
    expect(reader.pageIndex.value).toBe(6);
    expect(apiMock.shelf.getWorkState).toHaveBeenCalledTimes(1);

    resolveRemote({
      workId: 10,
      inShelf: true,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: makeMangaSummary(101, 15, '2026-12-17T02:00:00.000Z'),
    });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);

    // 远端校验返回后自动推进到第 15 页，且不发出冗余写请求
    expect(reader.pageIndex.value).toBe(15);
    expect(apiMock.history.upsert).not.toHaveBeenCalled();
  });
});
