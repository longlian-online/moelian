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
    const done = vi.fn<WorkLoadEvent['done']>();
    const context = setup((_page, nextSignal) => {
      signal = nextSignal;
      return new Promise((_resolve, reject) => {
        nextSignal.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      });
    });
    const loading = context.pagination.loadMore({ done });
    context.stop();
    expect(signal.aborted).toBe(true);
    await loading;
    expect(done).toHaveBeenLastCalledWith('empty');
  });

  it('KeepAlive pause 取消在途分页时回调 ok 而非锁死 empty，resume 后可继续加载下一页', async () => {
    let signal!: AbortSignal;
    const request = vi
      .fn<(page: number, signal: AbortSignal) => Promise<PublicWorkListOutput>>()
      .mockImplementationOnce((_page, nextSignal) => {
        signal = nextSignal;
        return new Promise((_resolve, reject) => {
          nextSignal.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      })
      .mockResolvedValueOnce(page([3, 4], 4));

    const context = setup(request);
    const firstDone = vi.fn<WorkLoadEvent['done']>();
    const firstLoad = context.pagination.loadMore({ done: firstDone });

    context.pagination.pause();
    expect(signal.aborted).toBe(true);
    // 即使在取消的 Promise 微任务落定前立刻切回，也必须回调 ok 而非 empty。
    expect(context.pagination.resume()).toBe(true);
    await firstLoad;
    expect(firstDone).toHaveBeenCalledWith('ok');

    // resume 消费完中断标记后，二次调用返回 false；随后 loadMore 正常拉取第 2 页。
    expect(context.pagination.resume()).toBe(false);
    const secondDone = vi.fn<WorkLoadEvent['done']>();
    await context.pagination.loadMore({ done: secondDone });
    expect(request.mock.calls.map((args) => args[0])).toEqual([2, 2]);
    expect(context.pagination.works.value.map((work) => work.id)).toEqual([1, 2, 3, 4]);
    expect(secondDone).toHaveBeenCalledWith('empty');
    context.stop();
  });

  it('pause 期间触发 loadMore 或首屏等待被 pause 中断均回调 ok，不发起重复请求', async () => {
    const scope = effectScope();
    const firstPage = ref<PublicWorkListOutput | undefined>(page([1, 2], 4));
    const key = ref('tag-a');
    const pending = ref(true);
    const request = vi
      .fn<(page: number, signal: AbortSignal) => Promise<PublicWorkListOutput>>()
      .mockResolvedValue(page([3, 4], 4));
    const pagination = scope.run(() =>
      useWorkPagination({
        firstPage,
        resetKey: key,
        pending,
        keepPreviousData: true,
        requestPage: request,
      }),
    );
    if (!pagination) throw new Error('expected pagination to be initialized');

    const pendingWaitDone = vi.fn<WorkLoadEvent['done']>();
    const pendingWaitTask = pagination.loadMore({ done: pendingWaitDone });
    pagination.pause();
    await pendingWaitTask;
    expect(pendingWaitDone).toHaveBeenCalledWith('ok');

    // 暂停态下再次触发 loadMore 直接回报 ok，不请求后端。
    const pausedDone = vi.fn<WorkLoadEvent['done']>();
    await pagination.loadMore({ done: pausedDone });
    expect(pausedDone).toHaveBeenCalledWith('ok');
    expect(request).not.toHaveBeenCalled();

    pending.value = false;
    expect(pagination.resume()).toBe(true);
    const nextDone = vi.fn<WorkLoadEvent['done']>();
    await pagination.loadMore({ done: nextDone });
    expect(request).toHaveBeenCalledTimes(1);
    expect(nextDone).toHaveBeenCalledWith('empty');
    scope.stop();
  });

  it('开启 keepPreviousData 时筛选切换期间保持挂载与 revision 不变，新数据落位后仅递增一次', async () => {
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
    expect(pagination.hasMultiplePages.value).toBe(true);
    expect(pagination.hasRetained.value).toBe(true);
    const revisionBeforeSwitch = pagination.revision.value;

    pending.value = true;
    key.value = 'tag-b';
    firstPage.value = undefined;
    expect(pagination.isRefreshing.value).toBe(true);
    expect(pagination.showInitialLoading.value).toBe(false);
    expect(pagination.revision.value).toBe(revisionBeforeSwitch);
    expect(pagination.works.value.map((work) => work.id)).toEqual([1, 2, 3, 4]);
    expect(pagination.total.value).toBe(4);
    expect(pagination.hasMultiplePages.value).toBe(true);

    const pendingLoadDone = vi.fn<WorkLoadEvent['done']>();
    const pendingLoadTask = pagination.loadMore({ done: pendingLoadDone });
    expect(pendingLoadDone).not.toHaveBeenCalled();

    firstPage.value = page([], 0);
    pending.value = false;
    await pendingLoadTask;
    expect(pendingLoadDone).toHaveBeenCalledWith('empty');
    expect(pagination.revision.value).toBe(revisionBeforeSwitch + 1);
    expect(pagination.works.value).toEqual([]);
    expect(pagination.total.value).toBe(0);
    expect(pagination.hasMultiplePages.value).toBe(false);

    shouldClear.value = true;
    expect(pagination.hasRetained.value).toBe(false);
    scope.stop();
  });

  it('开启 keepPreviousData 时沿用旧引用切回已缓存条件不脏读旧追加页', async () => {
    const scope = effectScope();
    const pageA = page([1, 2], 4);
    const pageB = page([10, 11], 2);
    const firstPage = ref<PublicWorkListOutput | undefined>(pageA);
    const key = ref('tag-a');
    const pending = ref(false);
    const pagination = scope.run(() =>
      useWorkPagination({
        firstPage,
        resetKey: key,
        pending,
        keepPreviousData: true,
        requestPage: async () => page([3, 4], 4),
      }),
    );
    if (!pagination) throw new Error('expected pagination to be initialized');

    await pagination.loadMore({ done: vi.fn<WorkLoadEvent['done']>() });
    expect(pagination.works.value.map((work) => work.id)).toEqual([1, 2, 3, 4]);

    pending.value = true;
    key.value = 'tag-b';
    firstPage.value = pageB;
    pending.value = false;
    expect(pagination.works.value.map((work) => work.id)).toEqual([10, 11]);

    key.value = 'tag-a';
    firstPage.value = pageA;
    expect(pagination.works.value.map((work) => work.id)).toEqual([1, 2]);

    pending.value = true;
    key.value = 'tag-c';
    expect(pagination.works.value.map((work) => work.id)).toEqual([1, 2]);
    scope.stop();
  });
});
