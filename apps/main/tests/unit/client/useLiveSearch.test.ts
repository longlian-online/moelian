import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';

import { useLiveSearch } from '~/composables/useLiveSearch';

const setup = () => {
  const search = vi.fn<(key?: string) => void>();
  const scope = effectScope();
  const state = scope.run(() => useLiveSearch(search));
  if (!state) throw new Error('expected live search state');
  return { search, ...state, stop: () => scope.stop() };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('页面作品列表即时搜索', () => {
  it('无需提交，输入停顿 250 毫秒后筛选，连续输入只应用最终关键词', async () => {
    const c = setup();
    c.update('星');
    await vi.advanceTimersByTimeAsync(150);
    c.update(' 星之彼方 ');
    await vi.advanceTimersByTimeAsync(249);
    expect(c.search).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(c.search).toHaveBeenCalledExactlyOnceWith('星之彼方');
    c.stop();
  });

  it.each(['', '   ', null, undefined])('删除内容后移除关键词：%s', async (value) => {
    const c = setup();
    c.update(value);
    await vi.advanceTimersByTimeAsync(250);
    expect(c.search).toHaveBeenCalledExactlyOnceWith(undefined);
    c.stop();
  });

  it('中文组词期间取消旧请求并不筛选，确认文字后自动筛选', async () => {
    const c = setup();
    c.update('旧');
    c.startComposition();
    c.update('xing');
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.search).not.toHaveBeenCalled();
    c.finishComposition('星');
    await vi.advanceTimersByTimeAsync(250);
    expect(c.search).toHaveBeenCalledExactlyOnceWith('星');
    c.stop();
  });

  it('非列表页结束组词时只复位状态，切回列表后可以筛选', async () => {
    const c = setup();
    c.startComposition();
    // 详情页结束组词后，后续列表页输入复用同一个搜索框。
    c.finishComposition('星', false);
    await vi.advanceTimersByTimeAsync(250);
    expect(c.search).not.toHaveBeenCalled();

    c.update('abc');
    await vi.advanceTimersByTimeAsync(250);
    expect(c.search).toHaveBeenCalledExactlyOnceWith('abc');
    c.stop();
  });

  it('确认中文后的普通输入事件不造成重复筛选', async () => {
    const c = setup();
    c.startComposition();
    c.finishComposition('星');
    c.update('星');
    await vi.advanceTimersByTimeAsync(250);
    expect(c.search).toHaveBeenCalledTimes(1);
    c.stop();
  });

  it('手动提交、清空或选择作品时可取消旧的自动筛选', async () => {
    const c = setup();
    c.update('星');
    c.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.search).not.toHaveBeenCalled();
    c.stop();
  });

  it('组件卸载后不再筛选', async () => {
    const c = setup();
    c.update('星');
    c.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.search).not.toHaveBeenCalled();
  });

  it('超长输入取消之前的筛选任务', async () => {
    const c = setup();
    c.update('星');
    c.update('a'.repeat(101));
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.search).not.toHaveBeenCalled();
    c.stop();
  });
});
