import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PublicWorkListOutput } from '@moelian/contracts/public';
import { useWebWorkStore } from '~/stores/web-works';
import type { FetchWorkPageQuery } from '~/utils/workList';

const { fetchWorkPageMock } = vi.hoisted(() => ({
  fetchWorkPageMock:
    vi.fn<(query: FetchWorkPageQuery, signal?: AbortSignal) => Promise<PublicWorkListOutput>>(),
}));

vi.mock('~/utils/workList', () => ({
  fetchWorkPage: fetchWorkPageMock,
}));

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const page = (total: number): PublicWorkListOutput => ({
  total,
  items: [],
});

beforeEach(() => {
  setActivePinia(createPinia());
  fetchWorkPageMock.mockReset();
});

describe('书架首屏请求', () => {
  it('旧响应晚到时仍保留最新搜索结果', async () => {
    const old = deferred<PublicWorkListOutput>();
    const latest = deferred<PublicWorkListOutput>();
    fetchWorkPageMock.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const store = useWebWorkStore();
    store.mangaState.searchKey = '旧搜索';
    const first = store.getAllManga();
    store.mangaState.searchKey = '新搜索';
    const second = store.getAllManga();
    latest.resolve(page(2));
    await second;
    old.resolve(page(1));
    await first;
    expect(store.mangaState.data?.total).toBe(2);
  });
  it('旧请求完成时不会提前结束新请求的加载状态', async () => {
    const old = deferred<PublicWorkListOutput>();
    const latest = deferred<PublicWorkListOutput>();
    fetchWorkPageMock.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const store = useWebWorkStore();
    const first = store.getAllManga();
    const second = store.getAllManga();
    old.resolve(page(1));
    await first;
    expect(store.mangaState.isLoading).toBe(true);
    latest.resolve(page(2));
    await second;
  });
  it('请求失败保留为错误，重试成功后清除错误', async () => {
    fetchWorkPageMock.mockRejectedValueOnce(new Error('暂时不可用')).mockResolvedValueOnce(page(3));
    const store = useWebWorkStore();
    await store.getAllManga();
    expect(store.mangaState.error).toBe('暂时不可用');
    expect(store.mangaState.data).toBeNull();
    await store.getAllManga();
    expect(store.mangaState.error).toBeNull();
    expect(store.mangaState.data?.total).toBe(3);
  });
});
