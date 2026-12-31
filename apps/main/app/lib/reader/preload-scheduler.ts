export type PreloadPriority = 'high' | 'auto' | 'low';

type ImageLoadStatus = 'idle' | 'queued' | 'loading' | 'ready' | 'error';

export interface PreloadTarget {
  index: number;
  priority: PreloadPriority;
  shouldDecode: boolean;
}

export interface ImageLoadEntry {
  status: ImageLoadStatus;
  priority: PreloadPriority;
  shouldDecode: boolean;
  decoded: boolean;
  retryCount: number;
  instant: boolean;
}

export interface ImageLoadResult {
  width: number;
  height: number;
  decoded: boolean;
  element?: HTMLImageElement;
  decode?: () => Promise<void>;
  fromCache?: boolean;
}

interface ImageLoadHandle {
  promise: Promise<ImageLoadResult>;
  cancel: () => void;
}

export type ImageLoader = (
  url: string,
  options: { priority: PreloadPriority; shouldDecode: boolean },
) => ImageLoadHandle;

export interface ImagePreloadSchedulerOptions {
  urls: Array<string>;
  concurrency: number;
  retryDelaysMs?: Array<number>;
  loadImage?: ImageLoader;
  adoptPrefetchedImage?: (url: string) => HTMLImageElement | undefined;
  onChange?: (states: Array<ImageLoadEntry>) => void;
  onPageLoaded?: (index: number, dimensions: { width: number; height: number }) => void;
  onLoadFailure?: (index: number) => void;
}

export interface ImagePreloadWindowSplice {
  removeFront?: number;
  removeBack?: number;
  prependUrls?: Array<string>;
  appendUrls?: Array<string>;
}

export interface ImagePreloadScheduler {
  getStates: () => Array<ImageLoadEntry>;
  getImageElement: (index: number) => HTMLImageElement | undefined;
  setConcurrency: (concurrency: number) => void;
  setPaused: (paused: boolean) => void;
  setMountedIndices: (indices: ReadonlySet<number>) => void;
  setTargets: (targets: Array<PreloadTarget>) => void;
  updateUrls: (nextUrls: Array<string>) => void;
  appendUrls: (extraUrls: Array<string>) => void;
  prependUrls: (extraUrls: Array<string>) => void;
  spliceWindow: (patch: ImagePreloadWindowSplice) => void;
  retryPage: (index: number) => void;
  dispose: () => void;
}

const DEFAULT_RETRY_DELAYS_MS = [600, 1500];

export const IDLE_IMAGE_LOAD_ENTRY: Readonly<ImageLoadEntry> = {
  status: 'idle',
  priority: 'auto',
  shouldDecode: false,
  decoded: false,
  retryCount: 0,
  instant: false,
};

const createInitialEntry = (): ImageLoadEntry => ({ ...IDLE_IMAGE_LOAD_ENTRY });

const decodeImageElement = async (img: HTMLImageElement): Promise<void> => {
  if (typeof img.decode === 'function') {
    await img.decode().catch(() => undefined);
  }
};

export const createConfiguredImage = (priority: PreloadPriority): HTMLImageElement => {
  const img = new Image();
  img.decoding = 'async';
  if ('fetchPriority' in img) {
    img.fetchPriority = priority;
  }
  return img;
};

const createBrowserImageLoader =
  (adoptPrefetchedImage?: (url: string) => HTMLImageElement | undefined): ImageLoader =>
  (url, options) => {
    let settled = false;
    const controller = new AbortController();
    const adopted = adoptPrefetchedImage?.(url);
    const usableAdopted =
      adopted && !(adopted.complete && adopted.naturalWidth === 0) ? adopted : undefined;
    const img = usableAdopted ?? createConfiguredImage(options.priority);
    if (usableAdopted && 'fetchPriority' in usableAdopted) {
      usableAdopted.fetchPriority = options.priority;
    }

    let rejectPending: ((reason?: unknown) => void) | null = null;

    const promise = new Promise<ImageLoadResult>((resolve, reject) => {
      rejectPending = reject;

      const finish = (fromCache: boolean) => {
        controller.abort();
        if (settled) return;
        const width = img.naturalWidth;
        const height = img.naturalHeight;
        if (width <= 0 || height <= 0) {
          settled = true;
          reject(new Error(`图片尺寸无效: ${url}`));
          return;
        }
        if (options.shouldDecode) {
          const finishDecoded = async () => {
            await decodeImageElement(img);
            if (settled) return;
            settled = true;
            resolve({ width, height, decoded: true, element: img, fromCache });
          };
          void finishDecoded();
          return;
        }
        settled = true;
        resolve({
          width,
          height,
          decoded: false,
          element: img,
          decode: () => decodeImageElement(img),
          fromCache,
        });
      };

      const handleError = () => {
        controller.abort();
        if (settled) return;
        settled = true;
        reject(new Error(`图片加载失败: ${url}`));
      };

      if (usableAdopted && usableAdopted.complete && usableAdopted.naturalWidth > 0) {
        finish(true);
        return;
      }

      img.addEventListener('load', () => finish(false), { once: true, signal: controller.signal });
      img.addEventListener('error', handleError, { once: true, signal: controller.signal });

      if (!usableAdopted) {
        img.src = url;
        if (img.complete && img.naturalWidth > 0) {
          finish(true);
        }
      }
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

interface ReadyAsset {
  element?: HTMLImageElement;
  decode?: () => Promise<void>;
  decoding: boolean;
}

interface SlotRef {
  index: number;
}

const shiftMapKeys = <T>(source: Map<number, T>, delta: number, maxExclusive: number) => {
  const shifted: Array<[number, T]> = [];
  for (const [key, value] of source.entries()) {
    const nextKey = key + delta;
    if (nextKey >= 0 && nextKey < maxExclusive) {
      shifted.push([nextKey, value]);
    }
  }
  source.clear();
  for (const [key, value] of shifted) {
    source.set(key, value);
  }
};

export const createImagePreloadScheduler = (
  options: ImagePreloadSchedulerOptions,
): ImagePreloadScheduler => {
  const urls = [...options.urls];
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const loadImage = options.loadImage ?? createBrowserImageLoader(options.adoptPrefetchedImage);

  const states: Array<ImageLoadEntry> = urls.map(() => createInitialEntry());
  const slots: Array<SlotRef> = urls.map((_, index) => ({ index }));
  let concurrency = Math.max(1, Math.floor(options.concurrency));
  let paused = false;
  let mountedIndices: ReadonlySet<number> = new Set();
  let targetOrder: Array<number> = [];
  let targetMap = new Map<number, PreloadTarget>();
  let disposed = false;

  const activeLoads = new Map<number, { token: number; handle: ImageLoadHandle }>();
  const retryTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const readyAssets = new Map<number, ReadyAsset>();
  let nextToken = 1;

  const cloneStates = (): Array<ImageLoadEntry> => states.map((entry) => ({ ...entry }));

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

  const abortLoad = (index: number) => {
    const active = activeLoads.get(index);
    if (!active) return;
    activeLoads.delete(index);
    active.handle.cancel();
  };

  const evictStaleAssets = (): boolean => {
    let changed = false;
    for (const cachedIndex of readyAssets.keys()) {
      if (!mountedIndices.has(cachedIndex) && !targetMap.has(cachedIndex)) {
        readyAssets.delete(cachedIndex);
        const entry = states[cachedIndex];
        if (entry?.status === 'ready') {
          states[cachedIndex] = createInitialEntry();
          changed = true;
        }
      }
    }
    return changed;
  };

  const promoteReadyDecode = (index: number) => {
    const slot = slots[index];
    const entry = states[index];
    const asset = readyAssets.get(index);
    if (
      !slot ||
      entry?.status !== 'ready' ||
      entry.decoded ||
      !asset ||
      asset.decoding ||
      !asset.decode
    ) {
      return;
    }

    asset.decoding = true;
    const runDecode = async () => {
      await asset.decode?.();
      const liveIndex = slot.index;
      if (disposed || readyAssets.get(liveIndex) !== asset) return;
      asset.decoding = false;
      asset.decode = undefined;
      const current = states[liveIndex];
      if (current?.status !== 'ready') return;
      current.decoded = true;
      emitChange();
    };
    void runDecode();
  };

  const handleLoadError = (index: number) => {
    if (disposed) return;
    const slot = slots[index];
    const entry = states[index];
    if (!slot || !entry) return;

    clearRetryTimer(index);
    readyAssets.delete(index);

    const firstAttemptFailed = entry.retryCount === 0;
    const delayMs = retryDelaysMs[entry.retryCount];
    if (delayMs !== undefined && targetMap.has(index)) {
      entry.retryCount += 1;
      entry.status = 'queued';
      const timer = setTimeout(() => {
        const liveIndex = slot.index;
        retryTimers.delete(liveIndex);
        if (disposed) return;
        if (!targetMap.has(liveIndex)) {
          const current = states[liveIndex];
          if (current?.status === 'queued') {
            current.status = 'idle';
            current.retryCount = 0;
            emitChange();
          }
          return;
        }
        pump();
      }, delayMs);
      retryTimers.set(index, timer);
      emitChange();
      if (firstAttemptFailed) {
        options.onLoadFailure?.(index);
      }
      pump();
      return;
    }

    entry.status = 'error';
    emitChange();
    options.onLoadFailure?.(index);
    pump();
  };

  const handleLoadSuccess = (index: number, result: ImageLoadResult) => {
    if (disposed) return;
    const entry = states[index];
    if (!entry) return;

    clearRetryTimer(index);

    if (!mountedIndices.has(index) && !targetMap.has(index)) {
      states[index] = createInitialEntry();
      emitChange();
      pump();
      return;
    }

    entry.status = 'ready';
    entry.retryCount = 0;
    entry.decoded = result.decoded;
    entry.instant = result.fromCache === true;
    readyAssets.set(index, {
      element: result.element,
      decode: result.decoded ? undefined : result.decode,
      decoding: false,
    });

    if (result.width > 0 && result.height > 0) {
      options.onPageLoaded?.(index, { width: result.width, height: result.height });
    }
    if (entry.shouldDecode && !entry.decoded) {
      promoteReadyDecode(index);
    }
    emitChange();
    pump();
  };

  const startLoad = (index: number, target: PreloadTarget) => {
    const slot = slots[index];
    const url = urls[index];
    if (!slot || !url) {
      handleLoadError(index);
      return;
    }
    const token = nextToken;
    nextToken += 1;
    const handle = loadImage(url, {
      priority: target.priority,
      shouldDecode: target.shouldDecode,
    });
    activeLoads.set(index, { token, handle });

    const runLoad = async () => {
      try {
        const result = await handle.promise;
        const liveIndex = slot.index;
        const current = activeLoads.get(liveIndex);
        if (disposed || current?.token !== token) return;
        activeLoads.delete(liveIndex);
        handleLoadSuccess(liveIndex, result);
      } catch {
        const liveIndex = slot.index;
        const current = activeLoads.get(liveIndex);
        if (disposed || current?.token !== token) return;
        activeLoads.delete(liveIndex);
        handleLoadError(liveIndex);
      }
    };
    void runLoad();
  };

  const pickLowerPriorityActiveIndex = (): number => {
    for (let cursor = targetOrder.length - 1; cursor >= 0; cursor -= 1) {
      const index = targetOrder[cursor];
      if (index === undefined || !activeLoads.has(index)) continue;
      if (targetMap.get(index)?.priority !== 'high') {
        return index;
      }
    }
    for (const activeIndex of activeLoads.keys()) {
      if (targetMap.get(activeIndex)?.priority !== 'high') {
        return activeIndex;
      }
    }
    return -1;
  };

  const pump = () => {
    if (disposed || paused) return;
    let changed = false;

    for (;;) {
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

      if (activeLoads.size >= concurrency) {
        if (target.priority !== 'high') break;
        const victimIndex = pickLowerPriorityActiveIndex();
        if (victimIndex === -1) break;
        abortLoad(victimIndex);
        const victimEntry = states[victimIndex];
        if (victimEntry) {
          victimEntry.status = targetMap.has(victimIndex) ? 'queued' : 'idle';
          changed = true;
        }
      }

      entry.status = 'loading';
      entry.priority = target.priority;
      entry.shouldDecode = target.shouldDecode;
      entry.instant = false;
      changed = true;

      startLoad(pickedIndex, target);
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
        if (activeLoads.has(index)) {
          abortLoad(index);
          states[index] = createInitialEntry();
          changed = true;
        }
        if (retryTimers.has(index)) {
          clearRetryTimer(index);
          if (entry.status === 'queued') {
            states[index] = createInitialEntry();
            changed = true;
          }
        } else if (entry.status === 'queued') {
          states[index] = createInitialEntry();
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
      } else if (entry.status === 'ready' && target.shouldDecode && !entry.decoded) {
        promoteReadyDecode(index);
      }
    }

    if (evictStaleAssets()) {
      changed = true;
    }

    if (changed) {
      emitChange();
    }
    pump();
  };

  const setMountedIndices = (indices: ReadonlySet<number>) => {
    if (disposed) return;
    mountedIndices = indices;
    if (evictStaleAssets()) {
      emitChange();
    }
  };

  const setConcurrency = (nextConcurrency: number) => {
    const normalized = Math.max(1, Math.floor(nextConcurrency));
    if (normalized === concurrency) return;
    concurrency = normalized;
    pump();
  };

  const setPaused = (nextPaused: boolean) => {
    if (disposed || paused === nextPaused) return;
    paused = nextPaused;
    if (!paused) {
      pump();
    }
  };

  const updateUrls = (nextUrls: Array<string>) => {
    if (disposed || nextUrls.length !== urls.length) return;
    let changed = false;

    for (let index = 0; index < nextUrls.length; index += 1) {
      const nextUrl = nextUrls[index];
      if (nextUrl === undefined || urls[index] === nextUrl) continue;
      urls[index] = nextUrl;

      const entry = states[index];
      if (!entry || entry.status === 'ready') continue;

      if (entry.status === 'loading') {
        abortLoad(index);
        entry.retryCount = 0;
        entry.status = targetMap.has(index) ? 'queued' : 'idle';
        changed = true;
        continue;
      }

      if (entry.status === 'error') {
        clearRetryTimer(index);
        entry.retryCount = 0;
        entry.status = targetMap.has(index) ? 'queued' : 'idle';
        changed = true;
        continue;
      }

      if (entry.status === 'queued' && retryTimers.has(index)) {
        clearRetryTimer(index);
        entry.retryCount = 0;
        changed = true;
      }
    }

    if (changed) {
      emitChange();
      pump();
    }
  };

  const spliceWindow = (patch: ImagePreloadWindowSplice) => {
    if (disposed) return;
    const removeFront = Math.min(urls.length, Math.max(0, Math.floor(patch.removeFront ?? 0)));
    const remainingAfterFront = urls.length - removeFront;
    const removeBack = Math.min(
      remainingAfterFront,
      Math.max(0, Math.floor(patch.removeBack ?? 0)),
    );
    const prependList = patch.prependUrls ?? [];
    const appendList = patch.appendUrls ?? [];
    if (
      removeFront === 0 &&
      removeBack === 0 &&
      prependList.length === 0 &&
      appendList.length === 0
    ) {
      return;
    }

    const oldLength = urls.length;
    for (let index = 0; index < removeFront; index += 1) {
      abortLoad(index);
      clearRetryTimer(index);
      readyAssets.delete(index);
    }
    for (let index = oldLength - removeBack; index < oldLength; index += 1) {
      abortLoad(index);
      clearRetryTimer(index);
      readyAssets.delete(index);
    }

    if (removeBack > 0) {
      urls.splice(oldLength - removeBack, removeBack);
      states.splice(oldLength - removeBack, removeBack);
      slots.splice(oldLength - removeBack, removeBack);
    }
    if (removeFront > 0) {
      urls.splice(0, removeFront);
      states.splice(0, removeFront);
      slots.splice(0, removeFront);
    }
    if (prependList.length > 0) {
      urls.unshift(...prependList);
      states.unshift(...prependList.map(() => createInitialEntry()));
      slots.unshift(...prependList.map((_, index) => ({ index })));
    }
    if (appendList.length > 0) {
      for (const url of appendList) {
        slots.push({ index: urls.length });
        urls.push(url);
        states.push(createInitialEntry());
      }
    }

    const nextLength = urls.length;
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index];
      if (slot) slot.index = index;
    }

    const delta = prependList.length - removeFront;
    const keptOldEnd = oldLength - removeBack;
    const nextMounted = new Set<number>();
    for (const index of mountedIndices) {
      if (index >= removeFront && index < keptOldEnd) {
        nextMounted.add(index + delta);
      }
    }
    mountedIndices = nextMounted;

    const nextTargetOrder: Array<number> = [];
    for (const index of targetOrder) {
      if (index >= removeFront && index < keptOldEnd) {
        nextTargetOrder.push(index + delta);
      }
    }
    targetOrder = nextTargetOrder;

    const nextTargetMap = new Map<number, PreloadTarget>();
    for (const [key, target] of targetMap) {
      if (key >= removeFront && key < keptOldEnd) {
        const nextKey = key + delta;
        nextTargetMap.set(nextKey, {
          index: nextKey,
          priority: target.priority,
          shouldDecode: target.shouldDecode,
        });
      }
    }
    targetMap = nextTargetMap;

    shiftMapKeys(activeLoads, delta, nextLength);
    shiftMapKeys(retryTimers, delta, nextLength);
    shiftMapKeys(readyAssets, delta, nextLength);
    emitChange();
  };

  const appendUrls = (extraUrls: Array<string>) => {
    spliceWindow({ appendUrls: extraUrls });
  };

  const prependUrls = (extraUrls: Array<string>) => {
    spliceWindow({ prependUrls: extraUrls });
  };

  const retryPage = (index: number) => {
    if (disposed) return;
    const entry = states[index];
    if (!entry || entry.status === 'loading') return;

    clearRetryTimer(index);
    readyAssets.delete(index);
    entry.retryCount = 0;
    entry.status = 'queued';
    entry.priority = 'high';
    entry.shouldDecode = true;
    entry.decoded = false;
    entry.instant = false;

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
    for (const active of activeLoads.values()) {
      active.handle.cancel();
    }
    activeLoads.clear();
    readyAssets.clear();
    targetOrder = [];
    targetMap.clear();
  };

  return {
    getStates: cloneStates,
    getImageElement: (index) => readyAssets.get(index)?.element,
    setConcurrency,
    setPaused,
    setMountedIndices,
    setTargets,
    updateUrls,
    appendUrls,
    prependUrls,
    spliceWindow,
    retryPage,
    dispose,
  };
};
