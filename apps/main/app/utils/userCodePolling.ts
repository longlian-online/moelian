import type { UserCodeStatus } from '@moelian/contracts/user';

const INITIAL_DELAY = 1500;
const MAX_DELAY = 5000;
const DELAY_STEP = 500;
const POLL_TIMEOUT = 5000;

export const pollUserCode = (
  query: (signal: AbortSignal) => Promise<UserCodeStatus>,
  signal: AbortSignal,
  seconds: number,
) => {
  const deadline = Date.now() + seconds * 1000;
  let delay = INITIAL_DELAY;
  const poll = async (): Promise<UserCodeStatus | undefined> => {
    await new Promise<void>((resolve) =>
      setTimeout(resolve, Math.min(delay, Math.max(0, deadline - Date.now()))),
    );
    if (signal.aborted) return undefined;
    delay = Math.min(MAX_DELAY, delay + DELAY_STEP);
    const visible = typeof document === 'undefined' || !document.hidden;
    if (!visible) {
      return Date.now() < deadline ? poll() : undefined;
    }
    const timeout = AbortSignal.timeout(POLL_TIMEOUT);
    // 查询断网不代表投递失败，保留冷却并在期限内继续查询。
    const result = await query(AbortSignal.any([signal, timeout])).catch(() => undefined);
    if (result && result.status !== 'PENDING') return result;
    return Date.now() < deadline ? poll() : undefined;
  };
  return poll();
};
