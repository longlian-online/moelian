import { releaseProxy, transfer, wrap } from 'comlink';
import type { Remote } from 'comlink';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';

import { probeImageDimensions } from '../core/image-dimensions.ts';
import type {
  ProcessImageRequest,
  ProcessImageResult,
  ProcessNovelRequest,
  ProcessNovelResult,
  ProcessorWorkerApi,
} from './worker-types.ts';
import { createAbortError } from './xhr-put.ts';

const MIN_WORKER_CONCURRENCY = 2;
const MAX_WORKER_CONCURRENCY = 4;
const DEFAULT_HARDWARE_CONCURRENCY = 4;
const UNKNOWN_IMAGE_ESTIMATED_PIXELS = 4_000_000;

export interface WorkerPoolOptions {
  readonly concurrency?: number;
  readonly maxInFlightPixels?: number;
  readonly processorOverride?: ProcessorWorkerApi;
  readonly createWorker?: () => Worker;
}

export interface UploadWorkerPool {
  readonly processImage: (request: ProcessImageRequest) => Promise<ProcessImageResult>;
  readonly processNovelDocument: (request: ProcessNovelRequest) => Promise<ProcessNovelResult>;
  readonly getInFlightPixels: () => number;
  readonly dispose: () => void;
}

interface WorkerSlot {
  readonly worker: Worker;
  readonly proxy: Remote<ProcessorWorkerApi>;
  readonly crashPromise: Promise<never>;
  readonly rejectCrash: (error: unknown) => void;
  busy: boolean;
  alive: boolean;
}

interface PendingBudgetWaiter {
  readonly pixels: number;
  readonly exclusive: boolean;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

export const resolveDefaultWorkerConcurrency = (): number => {
  const cores =
    typeof globalThis.navigator !== 'undefined' &&
    typeof globalThis.navigator.hardwareConcurrency === 'number' &&
    globalThis.navigator.hardwareConcurrency > 0
      ? globalThis.navigator.hardwareConcurrency
      : DEFAULT_HARDWARE_CONCURRENCY;
  return Math.min(Math.max(cores - 1, MIN_WORKER_CONCURRENCY), MAX_WORKER_CONCURRENCY);
};

const createDefaultWorker = (): Worker =>
  new Worker(new URL('./workers/processor.worker.ts', import.meta.url), {
    type: 'module',
  });

const prepareTransferableRequest = <TRequest extends { readonly bytes: Uint8Array }>(
  request: TRequest,
  isRemote: boolean,
): TRequest => {
  if (!isRemote || !(request.bytes.buffer instanceof ArrayBuffer)) {
    return request;
  }
  const copy = new Uint8Array(request.bytes.byteLength);
  copy.set(request.bytes);
  return transfer({ ...request, bytes: copy }, [copy.buffer]);
};

export const createWorkerPool = (options: WorkerPoolOptions = {}): UploadWorkerPool => {
  const concurrency = Math.max(1, options.concurrency ?? resolveDefaultWorkerConcurrency());
  const maxInFlightPixels = options.maxInFlightPixels ?? UPLOAD_LIMITS.MAX_IN_FLIGHT_DECODE_PIXELS;
  const workerFactory = options.createWorker ?? createDefaultWorker;
  const slots: Array<WorkerSlot> = [];
  const budgetWaiters: Array<PendingBudgetWaiter> = [];
  const slotWaiters: Array<{
    readonly resolve: () => void;
    readonly reject: (error: unknown) => void;
  }> = [];

  let disposed = false;
  let activeTasks = 0;
  let inFlightPixels = 0;
  let exclusiveActive = false;

  const assertActive = (): void => {
    if (disposed) {
      throw createAbortError('上传处理池已销毁');
    }
  };

  const canAcquireBudget = (pixels: number, exclusive: boolean): boolean => {
    if (exclusiveActive) {
      return false;
    }
    if (exclusive) {
      return inFlightPixels === 0;
    }
    return inFlightPixels === 0 || inFlightPixels + pixels <= maxInFlightPixels;
  };

  const drainBudgetWaiters = (): void => {
    let index = 0;
    while (index < budgetWaiters.length) {
      const waiter = budgetWaiters[index];
      if (!waiter) {
        break;
      }
      if (canAcquireBudget(waiter.pixels, waiter.exclusive)) {
        budgetWaiters.splice(index, 1);
        inFlightPixels += waiter.pixels;
        if (waiter.exclusive) {
          exclusiveActive = true;
        }
        waiter.resolve();
      } else {
        index += 1;
      }
    }
  };

  const acquirePixelBudget = async (pixels: number, exclusive: boolean): Promise<void> => {
    assertActive();
    if (canAcquireBudget(pixels, exclusive)) {
      inFlightPixels += pixels;
      if (exclusive) {
        exclusiveActive = true;
      }
      return;
    }
    await new Promise<void>((resolve, reject) => {
      budgetWaiters.push({ pixels, exclusive, resolve, reject });
    });
  };

  const releasePixelBudget = (pixels: number, exclusive: boolean): void => {
    inFlightPixels = Math.max(0, inFlightPixels - pixels);
    if (exclusive) {
      exclusiveActive = false;
    }
    drainBudgetWaiters();
  };

  const acquireSlot = async (): Promise<void> => {
    assertActive();
    if (activeTasks < concurrency) {
      activeTasks += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      slotWaiters.push({ resolve, reject });
    });
  };

  const releaseSlot = (): void => {
    const next = slotWaiters.shift();
    if (next !== undefined) {
      next.resolve();
      return;
    }
    activeTasks = Math.max(0, activeTasks - 1);
  };

  const destroySlot = (slot: WorkerSlot, reason?: unknown): void => {
    if (!slot.alive) {
      return;
    }
    slot.alive = false;
    slot.busy = false;
    slot.rejectCrash(reason ?? new Error('上传处理 Worker 异常终止'));
    try {
      slot.proxy[releaseProxy]();
    } catch {
      // pass
    }
    try {
      slot.worker.terminate();
    } catch {
      // pass
    }
    const idx = slots.indexOf(slot);
    if (idx !== -1) {
      slots.splice(idx, 1);
    }
  };

  const checkoutWorkerSlot = (): WorkerSlot => {
    const idle = slots.find((slot) => slot.alive && !slot.busy);
    if (idle !== undefined) {
      idle.busy = true;
      return idle;
    }
    const worker = workerFactory();
    const proxy = wrap<ProcessorWorkerApi>(worker);
    const { promise: crashPromise, reject: rejectCrash } = Promise.withResolvers<never>();
    // 防止空闲 Worker 异常退出触发未捕获 Rejection，在途 RPC 通过 Promise.race 感知崩溃。
    crashPromise.catch(() => {
      // pass
    });
    const slot: WorkerSlot = {
      worker,
      proxy,
      crashPromise,
      rejectCrash,
      busy: true,
      alive: true,
    };
    worker.addEventListener('error', (event) => {
      const message =
        typeof event.message === 'string' && event.message.length > 0
          ? event.message
          : '上传处理 Worker 崩溃';
      destroySlot(slot, new Error(message));
    });
    slots.push(slot);
    return slot;
  };

  const runWithProcessor = async <TResult>(
    executor: (
      api: ProcessorWorkerApi | Remote<ProcessorWorkerApi>,
      isRemote: boolean,
    ) => Promise<TResult>,
  ): Promise<TResult> => {
    await acquireSlot();
    try {
      assertActive();
      if (options.processorOverride !== undefined) {
        return await executor(options.processorOverride, false);
      }
      const slot = checkoutWorkerSlot();
      try {
        return await Promise.race([executor(slot.proxy, true), slot.crashPromise]);
      } catch (error: unknown) {
        destroySlot(slot, error);
        throw error;
      } finally {
        if (slot.alive) {
          slot.busy = false;
        }
      }
    } finally {
      releaseSlot();
    }
  };

  const processImage = async (request: ProcessImageRequest): Promise<ProcessImageResult> => {
    const dims = probeImageDimensions(request.bytes);
    const estimatedPixels =
      dims !== null ? dims.width * dims.height : UNKNOWN_IMAGE_ESTIMATED_PIXELS;
    const isExclusive =
      dims !== null &&
      (dims.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE ||
        estimatedPixels > UPLOAD_LIMITS.MAX_IMAGE_FAST_PATH_PIXELS);

    await acquirePixelBudget(estimatedPixels, isExclusive);
    try {
      return await runWithProcessor((api, isRemote) =>
        api.processImage(prepareTransferableRequest(request, isRemote)),
      );
    } finally {
      releasePixelBudget(estimatedPixels, isExclusive);
    }
  };

  const processNovelDocument = async (request: ProcessNovelRequest): Promise<ProcessNovelResult> =>
    runWithProcessor((api, isRemote) =>
      api.processNovelDocument(prepareTransferableRequest(request, isRemote)),
    );

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    const abortErr = createAbortError('上传处理池已销毁');
    while (budgetWaiters.length > 0) {
      budgetWaiters.shift()?.reject(abortErr);
    }
    while (slotWaiters.length > 0) {
      slotWaiters.shift()?.reject(abortErr);
    }
    while (slots.length > 0) {
      const slot = slots[0];
      if (slot !== undefined) {
        destroySlot(slot, abortErr);
      }
    }
  };

  return {
    processImage,
    processNovelDocument,
    getInFlightPixels: () => inFlightPixels,
    dispose,
  };
};
