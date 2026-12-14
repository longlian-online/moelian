import { useEffect, useRef, useState } from 'react';

import { writeTextToClipboard } from '@/lib/clipboard';

const DEFAULT_COPIED_RESET_DELAY_MS = 1800;

export interface UseCopyFeedbackReturn<TKey extends string> {
  copiedKey: TKey | null;
  copy: (key: TKey, text: string) => Promise<boolean>;
  reset: () => void;
}

export const useCopyFeedback = <TKey extends string>(
  resetDelayMs = DEFAULT_COPIED_RESET_DELAY_MS,
): UseCopyFeedbackReturn<TKey> => {
  const [copiedKey, setCopiedKey] = useState<TKey | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimerRef.current !== null) {
        clearTimeout(resetTimerRef.current);
      }
    },
    [],
  );

  const reset = (): void => {
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    setCopiedKey(null);
  };

  const copy = async (key: TKey, text: string): Promise<boolean> => {
    const ok = await writeTextToClipboard(text);
    if (!ok) {
      return false;
    }
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
    }
    setCopiedKey(key);
    resetTimerRef.current = setTimeout(() => {
      setCopiedKey(null);
      resetTimerRef.current = null;
    }, resetDelayMs);
    return true;
  };

  return { copiedKey, copy, reset };
};
