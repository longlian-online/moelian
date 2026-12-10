import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDebouncedSearchValue } from '@/hooks/useDebouncedSearchValue';

describe('useDebouncedSearchValue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('防抖提交去首尾空白的检索词，纯空白归约为 undefined 并随外部 urlValue 同步复位', () => {
    const onCommit = vi.fn<(nextValue: string | undefined) => void>();
    const { result, rerender } = renderHook(
      ({ urlValue }: { urlValue: string | undefined }) =>
        useDebouncedSearchValue(urlValue, onCommit, 200),
      { initialProps: { urlValue: undefined as string | undefined } },
    );

    expect(result.current[0]).toBe('');

    act(() => {
      result.current[1]('  白夜  ');
    });
    expect(result.current[0]).toBe('  白夜  ');

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(onCommit).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('白夜');

    rerender({ urlValue: '白夜' });
    expect(result.current[0]).toBe('白夜');

    act(() => {
      result.current[1]('   ');
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith(undefined);

    rerender({ urlValue: '外部重置' });
    expect(result.current[0]).toBe('外部重置');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onCommit).toHaveBeenCalledTimes(2);
  });
});
