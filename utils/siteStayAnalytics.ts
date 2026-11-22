const idleTimeoutMs = 2 * 60 * 1000;

/** 只结算最近有交互的前台时间，定时器延迟时也不会跨过闲置边界。 */
export const createSiteStayTimer = (report: (durationMs: number) => void, now: () => number) => {
  let startedAt: number | undefined;
  let activeUntil = 0;

  const checkpoint = (at = now()) => {
    if (startedAt === undefined) return;
    const endedAt = Math.min(at, activeUntil);
    const durationMs = Math.floor(endedAt - startedAt);
    if (at >= activeUntil) startedAt = undefined;
    else if (durationMs > 0) startedAt += durationMs;
    if (durationMs > 0) report(durationMs);
  };

  return {
    recordActivity() {
      const at = now();
      if (at >= activeUntil) checkpoint(at);
      startedAt ??= at;
      activeUntil = at + idleTimeoutMs;
    },
    checkpoint,
    pause() {
      checkpoint();
      startedAt = undefined;
    },
  };
};
