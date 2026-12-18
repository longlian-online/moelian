import type { UserReadingProgressSummary, UserUpsertHistoryBody } from '@moelian/contracts/user';

const DEFAULT_DEBOUNCE_MS = 1500;

interface PendingDebounceEntry {
  body: UserUpsertHistoryBody;
  onSynced?: (summary: UserReadingProgressSummary) => void;
}

interface QueuedWriteEntry {
  body: UserUpsertHistoryBody;
  writeEpoch: number;
  waiters: Array<(summary: UserReadingProgressSummary | null) => void>;
}

export interface ProgressTransportOptions {
  debounceMs?: number;
  send: (
    workId: number,
    body: UserUpsertHistoryBody,
    options: { keepalive: boolean; signal?: AbortSignal },
  ) => Promise<UserReadingProgressSummary>;
  onApplied: (workId: number, summary: UserReadingProgressSummary) => void;
  onError?: (error: unknown) => void;
}

export const createProgressTransport = (options: ProgressTransportOptions) => {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  let sessionEpoch = 0;
  const writeEpochs = new Map<number, number>();
  const inFlightPromises = new Map<number, Promise<void>>();
  const inFlightControllers = new Map<number, AbortController>();
  const queuedWrites = new Map<number, QueuedWriteEntry>();
  const debounceTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const debounceEntries = new Map<number, PendingDebounceEntry>();

  const bumpWriteEpoch = (workId: number): number => {
    const next = (writeEpochs.get(workId) ?? 0) + 1;
    writeEpochs.set(workId, next);
    return next;
  };

  const cancelDebounce = (workId: number) => {
    const timer = debounceTimers.get(workId);
    if (timer) {
      clearTimeout(timer);
      debounceTimers.delete(workId);
    }
    debounceEntries.delete(workId);
  };

  const dropQueued = (workId: number) => {
    const queued = queuedWrites.get(workId);
    if (!queued) return;
    queuedWrites.delete(workId);
    for (const resolve of queued.waiters) {
      resolve(null);
    }
  };

  const abortInFlight = (workId: number) => {
    const controller = inFlightControllers.get(workId);
    if (!controller) return;
    inFlightControllers.delete(workId);
    controller.abort();
  };

  const executeSend = async (
    workId: number,
    body: UserUpsertHistoryBody,
    reqSession: number,
    writeEpoch: number,
    keepalive: boolean,
  ): Promise<UserReadingProgressSummary | null> => {
    const controller = keepalive ? undefined : new AbortController();
    if (controller) {
      inFlightControllers.set(workId, controller);
    }
    try {
      const summary = await options.send(workId, body, {
        keepalive,
        signal: controller?.signal,
      });
      if (reqSession !== sessionEpoch || writeEpochs.get(workId) !== writeEpoch) {
        return null;
      }
      options.onApplied(workId, summary);
      return summary;
    } catch (error: unknown) {
      if (reqSession === sessionEpoch && !controller?.signal.aborted) {
        options.onError?.(error);
      }
      return null;
    } finally {
      if (
        controller &&
        reqSession === sessionEpoch &&
        inFlightControllers.get(workId) === controller
      ) {
        inFlightControllers.delete(workId);
      }
    }
  };

  const drainQueued = async (
    workId: number,
    reqSession: number,
    ownerToken: Promise<void>,
  ): Promise<void> => {
    if (reqSession !== sessionEpoch || inFlightPromises.get(workId) !== ownerToken) return;
    const next = queuedWrites.get(workId);
    if (!next) return;
    queuedWrites.delete(workId);
    const result = await executeSend(workId, next.body, reqSession, next.writeEpoch, false);
    for (const resolve of next.waiters) {
      resolve(result);
    }
    if (
      reqSession === sessionEpoch &&
      inFlightPromises.get(workId) === ownerToken &&
      queuedWrites.has(workId)
    ) {
      await drainQueued(workId, reqSession, ownerToken);
    }
  };

  const write = async (
    workId: number,
    body: UserUpsertHistoryBody,
    writeOptions?: { keepalive?: boolean },
  ): Promise<UserReadingProgressSummary | null> => {
    cancelDebounce(workId);
    const reqSession = sessionEpoch;
    const keepalive = writeOptions?.keepalive === true;
    const writeEpoch = bumpWriteEpoch(workId);

    if (!keepalive && inFlightPromises.has(workId)) {
      return new Promise<UserReadingProgressSummary | null>((resolve) => {
        const existing = queuedWrites.get(workId);
        if (existing) {
          existing.body = body;
          existing.writeEpoch = writeEpoch;
          existing.waiters.push(resolve);
          return;
        }
        queuedWrites.set(workId, { body, writeEpoch, waiters: [resolve] });
      });
    }

    if (keepalive) {
      // 离页 keepalive 立即发出并中止在途普通写入，压缩旧请求晚到覆写新进度的窗口。
      dropQueued(workId);
      abortInFlight(workId);
    }

    let releaseOwner!: () => void;
    const ownerToken = new Promise<void>((resolve) => {
      releaseOwner = resolve;
    });
    inFlightPromises.set(workId, ownerToken);

    let handedOff = false;
    try {
      const firstResult = await executeSend(workId, body, reqSession, writeEpoch, keepalive);
      if (
        reqSession === sessionEpoch &&
        inFlightPromises.get(workId) === ownerToken &&
        queuedWrites.has(workId)
      ) {
        handedOff = true;
        void drainQueued(workId, reqSession, ownerToken).finally(() => {
          if (reqSession === sessionEpoch && inFlightPromises.get(workId) === ownerToken) {
            inFlightPromises.delete(workId);
          }
          releaseOwner();
        });
      }
      return firstResult;
    } finally {
      if (!handedOff) {
        if (reqSession === sessionEpoch && inFlightPromises.get(workId) === ownerToken) {
          inFlightPromises.delete(workId);
        }
        releaseOwner();
      }
    }
  };

  const runScheduledEntry = async (
    workId: number,
    entry: PendingDebounceEntry,
    reqSession: number,
  ) => {
    const summary = await write(workId, entry.body);
    if (summary && reqSession === sessionEpoch) {
      entry.onSynced?.(summary);
    }
  };

  const schedule = (
    workId: number,
    body: UserUpsertHistoryBody,
    scheduleOptions?: { onSynced?: (summary: UserReadingProgressSummary) => void },
  ) => {
    cancelDebounce(workId);
    debounceEntries.set(workId, { body, onSynced: scheduleOptions?.onSynced });
    const reqSession = sessionEpoch;
    const timer = setTimeout(() => {
      if (reqSession !== sessionEpoch) return;
      debounceTimers.delete(workId);
      const entry = debounceEntries.get(workId);
      debounceEntries.delete(workId);
      if (!entry) return;
      void runScheduledEntry(workId, entry, reqSession);
    }, debounceMs);
    debounceTimers.set(workId, timer);
  };

  const cancel = (workId: number) => {
    cancelDebounce(workId);
    dropQueued(workId);
    abortInFlight(workId);
    bumpWriteEpoch(workId);
  };

  const reset = () => {
    sessionEpoch += 1;
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();
    debounceEntries.clear();
    for (const controller of inFlightControllers.values()) {
      controller.abort();
    }
    inFlightControllers.clear();
    inFlightPromises.clear();
    for (const workId of queuedWrites.keys()) {
      dropQueued(workId);
    }
    writeEpochs.clear();
  };

  const waitIdle = async (workId: number): Promise<void> => {
    const pending = inFlightPromises.get(workId);
    if (!pending) return;
    await pending;
    const next = inFlightPromises.get(workId);
    if (next && next !== pending) {
      await waitIdle(workId);
    }
  };

  const hasInFlight = (workId: number): boolean => inFlightPromises.has(workId);

  const getWriteEpoch = (workId: number): number => writeEpochs.get(workId) ?? 0;

  const snapshotWriteEpochs = (): Map<number, number> => new Map(writeEpochs);

  return {
    schedule,
    write,
    cancel,
    reset,
    waitIdle,
    hasInFlight,
    getWriteEpoch,
    snapshotWriteEpochs,
  };
};
