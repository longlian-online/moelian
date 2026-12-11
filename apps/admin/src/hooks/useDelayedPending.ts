import { useEffect, useState } from 'react';

const DEFAULT_SKELETON_DELAY_MS = 120;

// 请求短于延迟阈值时不闪现骨架，切章时随 scopeKey 重置计时，避免快网场景出现闪屏。
export const useDelayedPending = (
  pending: boolean,
  scopeKey: string | number | null,
  delayMs = DEFAULT_SKELETON_DELAY_MS,
): boolean => {
  const activeScopeKey = pending ? scopeKey : null;
  const [prevScopeKey, setPrevScopeKey] = useState<string | number | null>(null);
  const [revealed, setRevealed] = useState(false);

  if (activeScopeKey !== prevScopeKey) {
    setPrevScopeKey(activeScopeKey);
    setRevealed(false);
  }

  useEffect(() => {
    if (activeScopeKey === null) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setRevealed(true);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [activeScopeKey, delayMs]);

  return activeScopeKey !== null && revealed;
};
