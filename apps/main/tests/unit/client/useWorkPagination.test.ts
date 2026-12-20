import { describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';

import type { PublicWorkListOutput, PublicWorkSummary } from '@moelian/contracts/public';
import { useWorkPagination } from '~/composables/useWorkPagination';
import type { WorkLoadEvent } from '~/types/work-pagination';

const item = (id: number): PublicWorkSummary => ({
  id,
  title: `作品${id}`,
  author: '',
  group: null,
  coverUrl: null,
  description: '',
  lengthType: 'Short',
  serialStatus: 'Serializing',
  publishedChapterCount: 0,
  lastChapterSortOrder: null,
  lastChapterPublishedAt: null,
  tags: [],
  contentType: 'Manga',
});
const page = (ids: Array<number>, total = 4): PublicWorkListOutput => ({
  total,
  items: ids.map(item),
});
const setup = (
  requestPage: (page: number, signal: AbortSignal) => Promise<PublicWorkListOutput>,
) => {
  const scope = effectScope();
  const firstPage = ref<PublicWorkListOutput | null>(page([1, 2]));
  const key = ref('first');
  const pagination = scope.run(() => useWorkPagination({ firstPage, resetKey: key, requestPage }));
  if (!pagination) throw new Error('expected pagination to be initialized');
  return { firstPage, key, pagination, stop: () => scope.stop() };
};
describe('作品追加分页', () => {
  it('追加去重，同页重复条目也只显示一次', async () => {
    const context = setup(async () => page([2, 3, 3, 4]));
    const done = vi.fn<WorkLoadEvent['done']>();
    await context.pagination.loadMore({ done });
    expect(context.pagination.works.value.map((work) => work.id)).toEqual([1, 2, 3, 4]);
    expect(done).toHaveBeenLastCalledWith('empty');
    context.stop();
  });
  it('失败后重试相同页码，成功后继续下一页', async () => {
    const request = vi
      .fn<(page: number, signal: AbortSignal) => Promise<PublicWorkListOutput>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(page([3], 5))
      .mockResolvedValueOnce(page([4], 5));
    const context = setup(request);
    const done = vi.fn<WorkLoadEvent['done']>();
    await context.pagination.loadMore({ done });
    expect(done).toHaveBeenLastCalledWith('error');
    await context.pagination.loadMore({ done });
    await context.pagination.loadMore({ done });
    expect(request.mock.calls.map((args) => args[0])).toEqual([2, 2, 3]);
    expect(context.pagination.works.value.map((work) => work.id)).toEqual([1, 2, 3, 4]);
    context.stop();
  });
  it('筛选切换时取消追加且忽略晚到的旧结果', async () => {
    let finish!: (value: PublicWorkListOutput) => void;
    let signal!: AbortSignal;
    const context = setup((_, nextSignal) => {
      signal = nextSignal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const loading = context.pagination.loadMore({ done: vi.fn<WorkLoadEvent['done']>() });
    context.key.value = 'second';
    context.firstPage.value = page([9], 1);
    expect(signal.aborted).toBe(true);
    finish(page([3, 4]));
    await loading;
    expect(context.pagination.works.value.map((work) => work.id)).toEqual([9]);
    context.stop();
  });
  it('卸载时取消未完成请求', async () => {
    let signal!: AbortSignal;
    const context = setup((_, nextSignal) => {
      signal = nextSignal;
      return new Promise(() => {});
    });
    void context.pagination.loadMore({ done: vi.fn<WorkLoadEvent['done']>() });
    context.stop();
    expect(signal.aborted).toBe(true);
  });
  it('开启 keepPreviousData 时筛选切换保留上一批完整数据直到新结果返回，clearPreviousWhen 可显式清空', async () => {
    const scope = effectScope();
    const firstPage = ref<PublicWorkListOutput | undefined>(page([1, 2], 4));
    const key = ref('tag-a');
    const pending = ref(false);
    const shouldClear = ref(false);
    const pagination = scope.run(() =>
      useWorkPagination({
        firstPage,
        resetKey: key,
        pending,
        keepPreviousData: true,
        clearPreviousWhen: shouldClear,
        requestPage: async () => page([3, 4], 4),
      }),
    );
    if (!pagination) throw new Error('expected pagination to be initialized');

    await pagination.loadMore({ done: vi.fn<WorkLoadEvent['done']>() });
    expect(pagination.works.value.map((work) => work.id)).toEqual([1, 2, 3, 4]);
    expect(pagination.hasRetained.value).toBe(true);

    // 切换筛选并进入 pending：保留已追加的第 1+2 页列表与总数，避免高度塌陷。
    pending.value = true;
    key.value = 'tag-b';
    firstPage.value = undefined;
    expect(pagination.works.value.map((work) => work.id)).toEqual([1, 2, 3, 4]);
    expect(pagination.total.value).toBe(4);

    // 新结果为空时无缝切换为空列表。
    firstPage.value = page([], 0);
    pending.value = false;
    expect(pagination.works.value).toEqual([]);
    expect(pagination.total.value).toBe(0);

    // 显式清空条件触发后重置保留标记。
    shouldClear.value = true;
    expect(pagination.hasRetained.value).toBe(false);
    scope.stop();
  });
});
