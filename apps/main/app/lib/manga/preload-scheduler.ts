export type PreloadPriority = 'high' | 'auto' | 'low';

export type MangaPageLoadStatus = 'idle' | 'queued' | 'loading' | 'ready' | 'error';

export interface PreloadTarget {
  index: number;
  priority: PreloadPriority;
  shouldDecode: boolean;
}

export interface MangaPageLoadEntry {
  status: MangaPageLoadStatus;
  priority: PreloadPriority;
  shouldDecode: boolean;
  attempts: number;
  retryCount: number;
  naturalWidth?: number;
  naturalHeight?: number;
  decoded: boolean;
}

interface OffscreenLoadHandle {
  promise: Promise<{
    width: number;
    height: number;
    decoded: boolean;
    retained?: unknown;
  }>;
  cancel: () => void;
}

export type OffscreenImageLoader = (
  url: string,
  options: { priority: PreloadPriority; shouldDecode: boolean },
) => OffscreenLoadHandle;

export interface MangaPreloadSchedulerOptions {
  urls: Array<string>;
  concurrency: number;
  retryDelaysMs?: Array<number>;
  loadOffscreen?: OffscreenImageLoader;
  onChange?: (states: Array<MangaPageLoadEntry>) => void;
  onPageLoaded?: (index: number, dimensions: { width: number; height: number }) => void;
}

export interface MangaPreloadScheduler {
  getStates: () => Array<MangaPageLoadEntry>;
  setConcurrency: (concurrency: number) => void;
  setMountedIndices: (indices: ReadonlySet<number>) => void;
  setTargets: (targets: Array<PreloadTarget>) => void;
  markLoaded: (index: number, info: { width: number; height: number; decoded?: boolean }) => void;
  markError: (index: number) => void;
  cancelInFlight: (index: number) => void;
  retryPage: (index: number) => void;
  getWarmCacheSize: () => number;
  dispose: () => void;
}

const DEFAULT_RETRY_DELAYS_MS = [600, 1500];

const createInitialEntry = (): MangaPageLoadEntry => ({
  status: 'idle',
  priority: 'auto',
  shouldDecode: false,
  attempts: 0,
  retryCount: 0,
  decoded: false,
});

const createBrowserOffscreenImageLoader = (): OffscreenImageLoader => (url, options) => {
  let settled = false;
  const img = new Image();
  const controller = new AbortController();
  img.decoding = 'async';
  if ('fetchPriority' in img) {
    img.fetchPriority = options.priority;
  }

  let rejectPending: ((reason?: unknown) => void) | null = null;

  const promise = new Promise<{
    width: number;
    height: number;
    decoded: boolean;
    retained?: unknown;
  }>((resolve, reject) => {
    rejectPending = reject;
    const handleLoad = () => {
      controller.abort();
      if (settled) return;
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      if (options.shouldDecode && typeof img.decode === 'function') {
        const finishDecoded = async () => {
          await img.decode().catch(() => undefined);
          if (settled) return;
          settled = true;
          resolve({ width, height, decoded: true, retained: img });
        };
        void finishDecoded();
        return;
      }
      settled = true;
      resolve({ width, height, decoded: false, retained: img });
    };
    const handleError = () => {
      controller.abort();
      if (settled) return;
      settled = true;
      reject(new Error(`图片加载失败: ${url}`));
    };
    img.addEventListener('load', handleLoad, { once: true, signal: controller.signal });
    img.addEventListener('error', handleError, { once: true, signal: controller.signal });
    img.src = url;
  });

  return {
    promise,
    cancel: () => {
      if (settled) return;
      settled = true;
      controller.abort();
      img.src = '';
      rejectPending?.(new DOMException('预加载已取消', 'AbortError'));
    },
  };
};

export const createMangaPreloadScheduler = (
  options: MangaPreloadSchedulerOptions,
): MangaPreloadScheduler => {
  const urls = options.urls;
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const loadOffscreen = options.loadOffscreen ?? createBrowserOffscreenImageLoader();

  const states: Array<MangaPageLoadEntry> = urls.map(() => createInitialEntry());
  let concurrency = Math.max(1, Math.floor(options.concurrency));
  let mountedIndices: ReadonlySet<number> = new Set();
  let targetOrder: Array<number> = [];
  let targetMap = new Map<number, PreloadTarget>();
  let disposed = false;

  const inFlight = new Set<number>();
  const offscreenHandles = new Map<number, { token: number; handle: OffscreenLoadHandle }>();
  const retryTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const warmCache = new Map<number, unknown>();
  let nextToken = 1;

  const cloneStates = (): Array<MangaPageLoadEntry> => {
    const snapshot: Array<MangaPageLoadEntry> = [];
    for (const entry of states) {
      snapshot.push({ ...entry });
    }
    return snapshot;
  };

  const emitChange = () => {
    if (disposed) return;
    options.onChange?.(cloneStates());
  };

  const clearRetryTimer = (index: number) => {
    const timer = retryTimers.get(index);
    if (timer !== undefined) {
      clearTimeout(timer);
      retryTimers.delete(index);
    }
  };

  const abortOffscreen = (index: number) => {
    const active = offscreenHandles.get(index);
    if (!active) return;
    offscreenHandles.delete(index);
    active.handle.cancel();
  };

  const evictStaleWarmCache = () => {
    for (const cachedIndex of warmCache.keys()) {
      if (!targetMap.has(cachedIndex) || mountedIndices.has(cachedIndex)) {
        warmCache.delete(cachedIndex);
      }
    }
  };

  const startOffscreenLoad = (index: number, target: PreloadTarget) => {
    const url = urls[index];
    if (!url) {
      markError(index);
      return;
    }
    const token = nextToken;
    nextToken += 1;
    const handle = loadOffscreen(url, {
      priority: target.priority,
      shouldDecode: target.shouldDecode,
    });
    offscreenHandles.set(index, { token, handle });

    const runLoad = async () => {
      try {
        const result = await handle.promise;
        const current = offscreenHandles.get(index);
        if (disposed || current?.token !== token) return;
        offscreenHandles.delete(index);
        if (targetMap.has(index) && !mountedIndices.has(index) && result.retained !== undefined) {
          warmCache.set(index, result.retained);
        }
        markLoaded(index, {
          width: result.width,
          height: result.height,
          decoded: result.decoded,
        });
      } catch {
        const current = offscreenHandles.get(index);
        if (disposed || current?.token !== token) return;
        offscreenHandles.delete(index);
        markError(index);
      }
    };
    void runLoad();
  };

  const pump = () => {
    if (disposed) return;
    let changed = false;

    while (inFlight.size < concurrency) {
      let pickedIndex = -1;
      for (const index of targetOrder) {
        const entry = states[index];
        if (entry?.status === 'queued' && !retryTimers.has(index)) {
          pickedIndex = index;
          break;
        }
      }
      if (pickedIndex === -1) break;

      const entry = states[pickedIndex];
      const target = targetMap.get(pickedIndex);
      if (!entry || !target) break;

      entry.status = 'loading';
      entry.priority = target.priority;
      entry.shouldDecode = target.shouldDecode;
      entry.attempts += 1;
      inFlight.add(pickedIndex);
      changed = true;

      if (!mountedIndices.has(pickedIndex)) {
        startOffscreenLoad(pickedIndex, target);
      }
    }

    if (changed) {
      emitChange();
    }
  };

  const setTargets = (targets: Array<PreloadTarget>) => {
    if (disposed) return;

    const dedupedOrder: Array<number> = [];
    const nextMap = new Map<number, PreloadTarget>();
    for (const target of targets) {
      if (target.index < 0 || target.index >= urls.length) continue;
      if (nextMap.has(target.index)) continue;
      nextMap.set(target.index, target);
      dedupedOrder.push(target.index);
    }

    targetOrder = dedupedOrder;
    targetMap = nextMap;

    let changed = false;

    for (let index = 0; index < states.length; index += 1) {
      const entry = states[index];
      if (!entry) continue;

      const target = nextMap.get(index);
      if (!target) {
        if (retryTimers.has(index)) {
          clearRetryTimer(index);
          if (entry.status === 'queued') {
            entry.status = 'idle';
            entry.retryCount = 0;
            changed = true;
          }
        } else if (entry.status === 'queued') {
          entry.status = 'idle';
          changed = true;
        }
        continue;
      }

      if (entry.priority !== target.priority || entry.shouldDecode !== target.shouldDecode) {
        entry.priority = target.priority;
        entry.shouldDecode = target.shouldDecode;
        changed = true;
      }

      if (entry.status === 'idle') {
        entry.status = 'queued';
        changed = true;
      }
    }

    evictStaleWarmCache();

    if (changed) {
      emitChange();
    }
    pump();
  };

  const setMountedIndices = (indices: ReadonlySet<number>) => {
    if (disposed) return;
    mountedIndices = indices;
    evictStaleWarmCache();
  };

  const setConcurrency = (nextConcurrency: number) => {
    const normalized = Math.max(1, Math.floor(nextConcurrency));
    if (normalized === concurrency) return;
    concurrency = normalized;
    pump();
  };

  const markLoaded = (
    index: number,
    info: { width: number; height: number; decoded?: boolean },
  ) => {
    if (disposed) return;
    const entry = states[index];
    if (!entry) return;

    clearRetryTimer(index);
    inFlight.delete(index);
    offscreenHandles.delete(index);

    entry.status = 'ready';
    entry.retryCount = 0;
    if (info.width > 0 && info.height > 0) {
      entry.naturalWidth = info.width;
      entry.naturalHeight = info.height;
    }
    entry.decoded = info.decoded === true || entry.decoded;

    if (info.width > 0 && info.height > 0) {
      options.onPageLoaded?.(index, { width: info.width, height: info.height });
    }
    emitChange();
    pump();
  };

  const markError = (index: number) => {
    if (disposed) return;
    const entry = states[index];
    if (!entry) return;

    clearRetryTimer(index);
    inFlight.delete(index);
    offscreenHandles.delete(index);
    warmCache.delete(index);

    const delayMs = retryDelaysMs[entry.retryCount];
    if (delayMs !== undefined && targetMap.has(index)) {
      entry.retryCount += 1;
      entry.status = 'queued';
      const timer = setTimeout(() => {
        retryTimers.delete(index);
        if (disposed) return;
        if (!targetMap.has(index)) {
          const current = states[index];
          if (current?.status === 'queued') {
            current.status = 'idle';
            emitChange();
          }
          return;
        }
        pump();
      }, delayMs);
      retryTimers.set(index, timer);
      emitChange();
      pump();
      return;
    }

    entry.status = 'error';
    emitChange();
    pump();
  };

  const cancelInFlight = (index: number) => {
    if (disposed) return;
    const entry = states[index];
    if (!entry || !inFlight.has(index)) return;

    inFlight.delete(index);
    abortOffscreen(index);

    if (targetMap.has(index)) {
      entry.status = 'queued';
    } else {
      entry.status = 'idle';
    }
    emitChange();
    pump();
  };

  const retryPage = (index: number) => {
    if (disposed) return;
    const entry = states[index];
    if (!entry || entry.status === 'loading') return;

    clearRetryTimer(index);
    warmCache.delete(index);
    entry.retryCount = 0;
    entry.status = 'queued';
    entry.priority = 'high';
    entry.shouldDecode = true;

    const forcedTarget: PreloadTarget = {
      index,
      priority: 'high',
      shouldDecode: true,
    };
    targetMap.set(index, forcedTarget);
    targetOrder = [index, ...targetOrder.filter((item) => item !== index)];

    emitChange();
    pump();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const timer of retryTimers.values()) {
      clearTimeout(timer);
    }
    retryTimers.clear();
    for (const active of offscreenHandles.values()) {
      active.handle.cancel();
    }
    offscreenHandles.clear();
    inFlight.clear();
    warmCache.clear();
    targetOrder = [];
    targetMap.clear();
  };

  return {
    getStates: cloneStates,
    setConcurrency,
    setMountedIndices,
    setTargets,
    markLoaded,
    markError,
    cancelInFlight,
    retryPage,
    getWarmCacheSize: () => warmCache.size,
    dispose,
  };
};
