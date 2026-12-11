import { useEffect, useRef, useState } from 'react';

const DEFAULT_SEARCH_DEBOUNCE_MS = 280;

export const useDebouncedSearchValue = (
  urlValue: string | undefined,
  onCommit: (nextValue: string | undefined) => void,
  delayMs = DEFAULT_SEARCH_DEBOUNCE_MS,
): [string, (nextDraft: string) => void] => {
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

  return [draft, setDraft];
};
