import { useEffect, useRef, useState } from 'react';

const DEFAULT_COPIED_RESET_DELAY_MS = 1800;

interface ClipboardWriter {
  writeText: (text: string) => Promise<void>;
}

const isClipboardWriter = (value: unknown): value is ClipboardWriter =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'writeText') === 'function';

export const writeTextToClipboard = async (text: string): Promise<boolean> => {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const candidate: unknown = Reflect.get(navigator, 'clipboard');
  if (!isClipboardWriter(candidate)) {
    return false;
  }
  try {
    await candidate.writeText(text);
    return true;
  } catch {
    return false;
  }
};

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
