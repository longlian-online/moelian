import { useBlocker } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

import { confirm } from '@/stores/confirm.store';

export interface UseDirtyLeaveBlockerOptions {
  readonly isDirty: boolean;
  readonly disabled?: boolean;
}

export interface UseDirtyLeaveBlockerReturn {
  readonly allowNextNavigation: () => void;
}

export const useDirtyLeaveBlocker = ({
  isDirty,
  disabled = false,
}: UseDirtyLeaveBlockerOptions): UseDirtyLeaveBlockerReturn => {
  const bypassRef = useRef(false);

  useEffect(() => {
    if (!isDirty) {
      bypassRef.current = false;
    }
  }, [isDirty]);

  const allowNextNavigation = (): void => {
    bypassRef.current = true;
  };

  useBlocker({
    enableBeforeUnload: () => isDirty && !disabled && !bypassRef.current,
    disabled: disabled || !isDirty,
    shouldBlockFn: async () => {
      if (bypassRef.current) {
        bypassRef.current = false;
        return false;
      }
      if (disabled || !isDirty) {
        return false;
      }
      const confirmed = await confirm({
        title: '离开当前页面？',
        description: '当前有未保存的修改，离开后更改将丢失。',
        confirmLabel: '放弃并离开',
        cancelLabel: '继续编辑',
        tone: 'warning',
      });
      return !confirmed;
    },
  });

  return { allowNextNavigation };
};
