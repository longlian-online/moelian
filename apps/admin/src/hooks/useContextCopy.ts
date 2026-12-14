import { toast } from '@heroui/react';
import { useCallback } from 'react';
import type { MouseEvent } from 'react';

import { canWriteToClipboard, writeTextToClipboard } from '@/lib/clipboard';

export type ContextCopyHandler = (event: MouseEvent<HTMLElement>) => void;

export interface UseContextCopyReturn {
  createContextCopyHandler: (text: string | null | undefined, label?: string) => ContextCopyHandler;
}

const resolveTextToCopy = (
  target: EventTarget | null,
  fallbackText: string | null | undefined,
): string => {
  if (
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
    target.selectionStart !== null &&
    target.selectionEnd !== null &&
    target.selectionEnd > target.selectionStart
  ) {
    const selected = target.value.slice(target.selectionStart, target.selectionEnd).trim();
    if (selected.length > 0) {
      return selected;
    }
  }
  return fallbackText?.trim() ?? '';
};

/** 为任意元素生成右键快捷复制处理器；内容为空、按住 Shift 或无剪贴板权限时放行默认菜单。 */
export const useContextCopy = (): UseContextCopyReturn => {
  const createContextCopyHandler = useCallback(
    (text: string | null | undefined, label?: string): ContextCopyHandler =>
      (event) => {
        if (event.shiftKey || !canWriteToClipboard()) {
          return;
        }
        const value = resolveTextToCopy(event.currentTarget, text);
        if (value.length === 0) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const runCopy = async (): Promise<void> => {
          const ok = await writeTextToClipboard(value);
          if (ok) {
            toast.success(label !== undefined ? `已复制${label}` : '已复制到剪贴板');
          } else {
            toast.danger('复制失败，请手动复制');
          }
        };
        void runCopy();
      },
    [],
  );

  return { createContextCopyHandler };
};
