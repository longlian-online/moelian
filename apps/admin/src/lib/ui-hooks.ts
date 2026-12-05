import { useEffect, useRef, useState } from 'react';

import { copyToClipboard } from './clipboard';

const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const DEFAULT_SEARCH_DEBOUNCE_MS = 280;
const DEFAULT_COPIED_RESET_DELAY_MS = 1800;

export const resolveAdminAvatarInitial = (nickname: string, username: string): string => {
  const trimmed = nickname.trim();
  for (const { segment } of GRAPHEME_SEGMENTER.segment(trimmed)) {
    return segment.toUpperCase();
  }
  return username.slice(0, 1).toUpperCase() || 'M';
};

// 在退场动画保持期间（useOverlayExitHold）重开弹窗时递增 key，确保子表单状态重置。
export const useDialogOpenSession = (isOpen: boolean): number => {
  const [prevOpen, setPrevOpen] = useState(false);
  const [openSession, setOpenSession] = useState(0);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setOpenSession((count) => count + 1);
    }
  }
  return openSession;
};

export const useDebouncedSearchValue = (
  urlValue: string | undefined,
  onCommit: (nextValue: string | undefined) => void,
  delayMs = DEFAULT_SEARCH_DEBOUNCE_MS,
): readonly [string, (nextDraft: string) => void] => {
  const normalizedUrlValue = urlValue ?? '';
  const [draft, setDraft] = useState(normalizedUrlValue);
  const [syncedUrlValue, setSyncedUrlValue] = useState(normalizedUrlValue);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  });

  if (normalizedUrlValue !== syncedUrlValue) {
    setSyncedUrlValue(normalizedUrlValue);
    setDraft(normalizedUrlValue);
  }

  useEffect(() => {
    const trimmed = draft.trim();
    if (trimmed === normalizedUrlValue) {
      return undefined;
    }
    const timer = setTimeout(() => {
      onCommitRef.current(trimmed || undefined);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [delayMs, draft, normalizedUrlValue]);

  return [draft, setDraft] as const;
};

export interface UseCopyFeedbackReturn<TKey extends string> {
  readonly copiedKey: TKey | null;
  readonly copy: (key: TKey, text: string) => Promise<boolean>;
  readonly reset: () => void;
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
    const ok = await copyToClipboard(text);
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
