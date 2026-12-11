import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDelayedPending } from '@/hooks/useDelayedPending';

describe('useDelayedPending', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('延迟阈值内不显露骨架，超阈值后显露并在切换 scopeKey 或结束加载时立即复位', () => {
    const { result, rerender } = renderHook(
      ({ pending, scopeKey }: { pending: boolean; scopeKey: string | number | null }) =>
        useDelayedPending(pending, scopeKey, 120),
      { initialProps: { pending: true, scopeKey: 1 as string | number | null } },
    );

    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(119);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);

    rerender({ pending: true, scopeKey: 2 });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(result.current).toBe(true);

    rerender({ pending: false, scopeKey: 2 });
    expect(result.current).toBe(false);
  });
});
