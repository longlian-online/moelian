import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';

import {
  resetSearchRecommendationCache,
  useSearchSuggestions,
} from '~/composables/useSearchSuggestions';
import type { RecommendationCache, SearchSuggestion } from '~/composables/useSearchSuggestions';

type SearchRequest = NonNullable<Parameters<typeof useSearchSuggestions>[1]>;
type RecommendationRequest = NonNullable<Parameters<typeof useSearchSuggestions>[2]>;
type SuggestionOptions = NonNullable<Parameters<typeof useSearchSuggestions>[3]>;

const book: SearchSuggestion = {
  id: 1,
  title: '漫画',
  author: '作者',
  group: '九九组',
  coverUrl: '/cover.jpg',
  contentType: 'Manga',
};

const setup = (
  request = vi.fn<SearchRequest>().mockResolvedValue([book]),
  options?: SuggestionOptions,
) => {
  const scope = effectScope();
  const input = ref<string | null>('');
  const recommend = vi
    .fn<RecommendationRequest>()
    .mockResolvedValue([{ ...book, id: 3, contentType: 'Novel' }]);
  const state = scope.run(() => useSearchSuggestions(input, request, recommend, options));
  if (!state) throw new Error('expected search suggestions state');
  state.focused.value = true;
  return { input, state, request, recommend, stop: () => scope.stop() };
};

afterEach(() => {
  vi.useRealTimers();
  resetSearchRecommendationCache();
});

describe('搜索联想', () => {
  it('等待新关键词的联想时不能选中上一轮结果', async () => {
    vi.useFakeTimers();
    const c = setup();
    c.input.value = '漫画';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(c.state.items.value).toEqual([book]);

    c.input.value = '小说';
    await nextTick();
    c.state.move(1);
    expect(c.state.items.value).toEqual([]);
    expect(c.state.activeIndex.value).toBe(-1);
    c.stop();
  });

  it('取消组词且关键词不变时恢复被中断的联想', async () => {
    vi.useFakeTimers();
    const c = setup();
    c.input.value = '漫画';
    await nextTick();
    c.state.composing.value = true;
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(c.request).not.toHaveBeenCalled();

    c.state.composing.value = false;
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(c.state.items.value).toEqual([book]);
    c.stop();
  });

  it('推荐缓存过期后，焦点未离开时重新展开也会刷新', async () => {
    vi.useFakeTimers();
    const c = setup();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    c.state.close();
    vi.setSystemTime(Date.now() + 300_000);
    c.recommend.mockResolvedValue([{ ...book, id: 4 }]);
    c.state.reopen();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.recommend).toHaveBeenCalledTimes(2);
    expect(c.state.items.value).toEqual([{ ...book, id: 4 }]);
    c.stop();
  });

  it('过期推荐刷新失败时清空旧推荐，保留关键词搜索', async () => {
    vi.useFakeTimers();
    const c = setup();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + 300_000);
    c.recommend.mockRejectedValue(new Error('unavailable'));
    c.state.reopen();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.state.items.value).toEqual([]);
    expect(c.state.failed.value).toBe(true);
    c.input.value = '漫画';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(c.state.items.value).toEqual([book]);
    expect(c.state.failed.value).toBe(false);
    c.stop();
  });

  it('选择推荐后再次点击输入框，即使没有新的 focus 事件也能展开缓存推荐', async () => {
    const c = setup();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    c.state.close();
    c.state.focused.value = false;
    await nextTick();
    expect(c.state.open.value).toBe(false);
    c.state.reopen();
    await nextTick();
    expect(c.state.open.value).toBe(true);
    expect(c.state.items.value[0]?.id).toBe(3);
    expect(c.recommend).toHaveBeenCalledTimes(1);
    c.stop();
  });

  it('未聚焦时不主动请求推荐，共享缓存可跨组件复用', async () => {
    vi.useFakeTimers();
    const sharedCache: RecommendationCache = {
      items: undefined,
      expireAt: 0,
      inflight: undefined,
    };
    const recommend = vi
      .fn<RecommendationRequest>()
      .mockResolvedValue([{ ...book, id: 7, contentType: 'Novel' }]);
    const scope1 = effectScope();
    const input1 = ref('');
    const s1 = scope1.run(() =>
      useSearchSuggestions(input1, vi.fn<SearchRequest>(), recommend, { cache: sharedCache }),
    );
    if (!s1) throw new Error('expected state');
    await nextTick();
    expect(recommend).not.toHaveBeenCalled();
    s1.focused.value = true;
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(recommend).toHaveBeenCalledTimes(1);
    expect(s1.items.value[0]?.id).toBe(7);
    scope1.stop();

    const scope2 = effectScope();
    const input2 = ref('');
    const s2 = scope2.run(() =>
      useSearchSuggestions(input2, vi.fn<SearchRequest>(), recommend, { cache: sharedCache }),
    );
    if (!s2) throw new Error('expected state');
    s2.focused.value = true;
    await nextTick();
    expect(recommend).toHaveBeenCalledTimes(1);
    expect(s2.items.value[0]?.id).toBe(7);
    scope2.stop();
  });

  it('focus 后紧跟 click 触发 reopen 不会中止正在加载的推荐请求', async () => {
    vi.useFakeTimers();
    const deferred = Promise.withResolvers<Array<SearchSuggestion>>();
    const recommend = vi.fn<RecommendationRequest>().mockImplementation((signal) => {
      signal.addEventListener('abort', () => deferred.reject(new Error('aborted')));
      return deferred.promise;
    });
    const scope = effectScope();
    const input = ref('');
    const state = scope.run(() => useSearchSuggestions(input, vi.fn<SearchRequest>(), recommend));
    if (!state) throw new Error('expected search suggestions state');
    state.focused.value = true;
    await nextTick();
    state.reopen();
    await nextTick();
    deferred.resolve([{ ...book, id: 9 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(recommend).toHaveBeenCalledTimes(1);
    expect(state.failed.value).toBe(false);
    expect(state.items.value).toEqual([{ ...book, id: 9 }]);
    scope.stop();
  });

  it('空框聚焦显示推荐，重新点击可展开，键盘可选择推荐', async () => {
    vi.useFakeTimers();
    const c = setup();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.recommend).toHaveBeenCalledTimes(1);
    expect(c.request).not.toHaveBeenCalled();
    expect(c.state.open.value).toBe(true);
    expect(c.state.items.value[0]?.coverUrl).toBe('/cover.jpg');
    c.state.close();
    c.state.reopen();
    expect(c.state.activeIndex.value).toBe(-1);
    c.state.move(1);
    expect(c.state.activeIndex.value).toBe(0);
    c.stop();
  });

  it('推荐的迟到响应不能覆盖关键词联想', async () => {
    vi.useFakeTimers();
    const scope = effectScope();
    const input = ref('');
    const recommendation = Promise.withResolvers<Array<SearchSuggestion>>();
    const state = scope.run(() =>
      useSearchSuggestions(
        input,
        async () => [book],
        () => recommendation.promise,
      ),
    );
    if (!state) throw new Error('expected search suggestions state');
    state.focused.value = true;
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    input.value = '漫画';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    recommendation.resolve([{ ...book, id: 99 }]);
    await Promise.resolve();
    expect(state.items.value).toEqual([book]);
    scope.stop();
  });

  it('关键词联想带 150ms 防抖并按 trim 去重，避免空格触发重复请求或闪空', async () => {
    vi.useFakeTimers();
    const c = setup();
    c.input.value = '漫';
    await nextTick();
    expect(c.request).not.toHaveBeenCalled();
    c.input.value = '漫画';
    await nextTick();
    await vi.advanceTimersByTimeAsync(149);
    expect(c.request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(c.request).toHaveBeenCalledTimes(1);
    expect(c.request.mock.calls[0]?.[0]).toBe('漫画');
    expect(c.request.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
    expect(c.state.items.value).toEqual([book]);

    // 末尾增删空格不重复请求也不清空已有结果
    c.input.value = ' 漫画 ';
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(c.request).toHaveBeenCalledTimes(1);
    expect(c.state.items.value).toEqual([book]);
    c.stop();
  });

  it('点击清空后即使 v-model 异步置为 null 也保持下拉关闭，直到重新打开', async () => {
    vi.useFakeTimers();
    const c = setup();
    c.input.value = '漫画';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(c.state.open.value).toBe(true);

    c.state.clear();
    c.input.value = null;
    await nextTick();
    await vi.advanceTimersByTimeAsync(200);
    expect(c.state.open.value).toBe(false);

    c.state.reopen();
    await nextTick();
    expect(c.state.open.value).toBe(true);
    c.stop();
  });

  it('输入法组合期间不请求；上下选择循环，Esc 关闭后可重新选择', async () => {
    vi.useFakeTimers();
    const c = setup();
    c.state.composing.value = true;
    c.input.value = '漫画';
    await nextTick();
    await vi.advanceTimersByTimeAsync(400);
    expect(c.request).not.toHaveBeenCalled();
    c.state.composing.value = false;
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    c.state.move(-1);
    expect(c.state.activeIndex.value).toBe(0);
    c.state.close();
    expect(c.state.open.value).toBe(false);
    c.state.move(1);
    expect(c.state.open.value).toBe(true);
    c.stop();
  });

  it('过期请求不覆盖新结果；清空输入切回推荐', async () => {
    vi.useFakeTimers();
    const previous = Promise.withResolvers<Array<SearchSuggestion>>();
    const request = vi
      .fn<SearchRequest>()
      .mockImplementationOnce(() => previous.promise)
      .mockResolvedValue([book]);
    const c = setup(request);
    c.input.value = '旧';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    c.input.value = '新';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    previous.resolve([{ ...book, id: 2 }]);
    await Promise.resolve();
    expect(c.state.items.value).toEqual([book]);
    c.input.value = '';
    await nextTick();
    expect(c.state.open.value).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.state.isRecommendation.value).toBe(true);
    expect(c.state.items.value[0]?.id).toBe(3);
    c.stop();
  });

  it('失败显示错误状态，失焦取消等待中的请求', async () => {
    vi.useFakeTimers();
    const c = setup(vi.fn<SearchRequest>().mockRejectedValue(new Error('offline')));
    c.input.value = '漫画';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(c.state.failed.value).toBe(true);
    c.input.value = '作者';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    c.state.focused.value = false;
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.request.mock.calls[1]?.[1].aborted).toBe(true);
    expect(c.state.open.value).toBe(false);
    c.stop();
  });

  it('原子绑定 settledQuery：推荐态为空、防抖/空格去重不丢失、IME 组合期间隐藏且结束后恢复', async () => {
    vi.useFakeTimers();
    const c = setup();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.state.isRecommendation.value).toBe(true);
    expect(c.state.settledQuery.value).toBe('');

    c.input.value = '漫画';
    await nextTick();
    expect(c.state.settledQuery.value).toBe('');
    await vi.advanceTimersByTimeAsync(150);
    expect(c.state.items.value).toEqual([book]);
    expect(c.state.settledQuery.value).toBe('漫画');

    // 仅增删首尾空格复用原结果时保留 settledQuery
    c.input.value = ' 漫画 ';
    await nextTick();
    expect(c.state.settledQuery.value).toBe('漫画');

    // 输入法组合输入期间隐藏高亮，取消组合且关键词不变时恢复高亮
    c.state.composing.value = true;
    await nextTick();
    expect(c.state.settledQuery.value).toBe('');
    c.state.composing.value = false;
    await nextTick();
    expect(c.state.settledQuery.value).toBe('漫画');
    expect(c.state.items.value).toEqual([book]);

    // 清空后置空 settledQuery
    c.state.clear();
    expect(c.state.settledQuery.value).toBe('');
    c.stop();
  });
});
