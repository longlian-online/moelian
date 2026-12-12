import { afterEach, expect, it, vi } from 'vitest';

import { pollUserCode } from '~/utils/userCodePolling';

afterEach(() => {
  vi.useRealTimers();
});

it('查询中途网络错误后仍能确认发送成功', async () => {
  vi.useFakeTimers();
  const query = vi
    .fn<Parameters<typeof pollUserCode>[0]>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ status: 'PENDING' })
    .mockResolvedValue({ status: 'SENT', delivery: 'smtp' });
  const result = pollUserCode(query, new AbortController().signal, 60);
  await vi.advanceTimersByTimeAsync(6000);
  expect(await result).toEqual({ status: 'SENT', delivery: 'smtp' });
  expect(query).toHaveBeenCalledTimes(3);
});

it('发送失败后不再查询', async () => {
  vi.useFakeTimers();
  const query = vi.fn<Parameters<typeof pollUserCode>[0]>().mockResolvedValue({ status: 'FAILED' });
  const result = pollUserCode(query, new AbortController().signal, 60);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await result).toEqual({ status: 'FAILED' });
  expect(query).toHaveBeenCalledTimes(1);
});

it('换邮箱或离开页面时取消轮询', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const query = vi.fn<Parameters<typeof pollUserCode>[0]>();
  const result = pollUserCode(query, controller.signal, 60);
  controller.abort();
  await vi.advanceTimersByTimeAsync(5000);
  expect(await result).toBeUndefined();
  expect(query).not.toHaveBeenCalled();
});

it('查询持续断网时到期停止，不误报投递失败', async () => {
  vi.useFakeTimers();
  const query = vi.fn<Parameters<typeof pollUserCode>[0]>().mockRejectedValue(new Error('offline'));
  const result = pollUserCode(query, new AbortController().signal, 60);
  await vi.advanceTimersByTimeAsync(65000);
  expect(await result).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it('等待较长时降低查询频率，页面隐藏时暂停网络请求', async () => {
  vi.useFakeTimers();
  const page = { hidden: true };
  vi.stubGlobal('document', page);
  try {
    const query = vi
      .fn<Parameters<typeof pollUserCode>[0]>()
      .mockResolvedValue({ status: 'PENDING' });
    const result = pollUserCode(query, new AbortController().signal, 60);
    await vi.advanceTimersByTimeAsync(6000);
    expect(query).not.toHaveBeenCalled();
    page.hidden = false;
    await vi.advanceTimersByTimeAsync(54000);
    expect(await result).toBeUndefined();
    expect(query.mock.calls.length).toBeGreaterThan(0);
    expect(query.mock.calls.length).toBeLessThan(16);
  } finally {
    vi.unstubAllGlobals();
  }
});
