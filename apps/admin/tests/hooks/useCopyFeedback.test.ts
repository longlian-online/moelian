import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCopyFeedback } from '@/hooks/useCopyFeedback';

describe('useCopyFeedback', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('剪贴板写入成功后高亮 copiedKey 并在延时后自动复位，支持手动 reset 与连续复制重置计时', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { result, unmount } = renderHook(() => useCopyFeedback<'email' | 'body'>(1000));
    expect(result.current.copiedKey).toBeNull();

    let ok = false;
    await act(async () => {
      ok = await result.current.copy('email', 'contact@moelian.test');
    });
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('contact@moelian.test');
    expect(result.current.copiedKey).toBe('email');

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(result.current.copiedKey).toBe('email');

    await act(async () => {
      ok = await result.current.copy('body', '来信正文');
    });
    expect(ok).toBe(true);
    expect(result.current.copiedKey).toBe('body');

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(result.current.copiedKey).toBe('body');

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(result.current.copiedKey).toBeNull();

    await act(async () => {
      await result.current.copy('email', 'contact@moelian.test');
    });
    expect(result.current.copiedKey).toBe('email');
    act(() => {
      result.current.reset();
    });
    expect(result.current.copiedKey).toBeNull();
    unmount();
  });

  it('剪贴板拒绝或不可用时返回 false 且不置亮 copiedKey', async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('Permission denied'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { result } = renderHook(() => useCopyFeedback<'contact'>());

    let deniedOk = true;
    await act(async () => {
      deniedOk = await result.current.copy('contact', 'denied');
    });
    expect(deniedOk).toBe(false);
    expect(result.current.copiedKey).toBeNull();

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });

    let unsupportedOk = true;
    await act(async () => {
      unsupportedOk = await result.current.copy('contact', 'unsupported');
    });
    expect(unsupportedOk).toBe(false);
    expect(result.current.copiedKey).toBeNull();
  });
});
