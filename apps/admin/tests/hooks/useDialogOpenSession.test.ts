import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';

describe('useDialogOpenSession', () => {
  it('每次从关闭切为打开时递增会话计数，持续打开或关闭不重复递增', () => {
    const { result, rerender } = renderHook(({ isOpen }) => useDialogOpenSession(isOpen), {
      initialProps: { isOpen: false },
    });

    expect(result.current).toBe(0);

    rerender({ isOpen: true });
    expect(result.current).toBe(1);

    rerender({ isOpen: true });
    expect(result.current).toBe(1);

    rerender({ isOpen: false });
    expect(result.current).toBe(1);

    rerender({ isOpen: true });
    expect(result.current).toBe(2);
  });
});
