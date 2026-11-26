import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';

import { useSearchSuggestions } from '~/composables/useSearchSuggestions';
import type { SearchSuggestion } from '~/composables/useSearchSuggestions';

type SearchRequest = NonNullable<Parameters<typeof useSearchSuggestions>[1]>;
type RecommendationRequest = NonNullable<Parameters<typeof useSearchSuggestions>[2]>;
const book: SearchSuggestion = {
  id: 1,
  title: '漫画',
  author: '作者',
  coverUrl: '/cover.jpg',
  type: 'Manga',
};
const setup = (request = vi.fn<SearchRequest>().mockResolvedValue([book])) => {
  const scope = effectScope();
  const input = ref('');
  const recommend = vi
    .fn<RecommendationRequest>()
    .mockResolvedValue([{ ...book, id: 3, type: 'Novel' }]);
  const state = scope.run(() => useSearchSuggestions(input, request, recommend));
  if (!state) throw new Error('expected search suggestions state');
  state.focused.value = true;
  return { input, state, request, recommend, stop: () => scope.stop() };
};
afterEach(() => vi.useRealTimers());
describe('搜索联想', () => {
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
    await vi.advanceTimersByTimeAsync(0);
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
  it('预取推荐并缓存，聚焦和再次聚焦不重复请求', async () => {
    const c = setup();
    c.state.focused.value = false;
    await nextTick();
    c.state.prefetch();
    await new Promise((resolve) => setTimeout(resolve, 0));
    c.state.focused.value = true;
    await nextTick();
    expect(c.state.items.value[0]?.id).toBe(3);
    c.state.focused.value = false;
    await nextTick();
    c.state.focused.value = true;
    await nextTick();
    expect(c.recommend).toHaveBeenCalledTimes(1);
    c.stop();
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
    await vi.advanceTimersByTimeAsync(10);
    recommendation.resolve([{ ...book, id: 99 }]);
    await Promise.resolve();
    expect(state.items.value).toEqual([book]);
    scope.stop();
  });
  it('输入后立即请求，无定时延迟，并清理首尾空格', async () => {
    vi.useFakeTimers();
    const c = setup();
    c.input.value = '漫';
    await nextTick();
    expect(c.request).toHaveBeenCalledWith('漫', expect.any(AbortSignal));
    c.input.value = ' 漫画 ';
    await nextTick();
    await Promise.resolve();
    expect(c.request).toHaveBeenCalledWith('漫画', expect.any(AbortSignal));
    expect(c.state.items.value).toEqual([book]);
    c.stop();
  });
  it('输入法组合期间不请求；上下选择循环，Esc关闭后可重新选择', async () => {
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
    await vi.advanceTimersByTimeAsync(300);
    c.input.value = '新';
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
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
    await vi.advanceTimersByTimeAsync(300);
    expect(c.state.failed.value).toBe(true);
    c.input.value = '作者';
    await nextTick();
    c.state.focused.value = false;
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.request.mock.calls[1]?.[1].aborted).toBe(true);
    expect(c.state.open.value).toBe(false);
    c.stop();
  });
});
