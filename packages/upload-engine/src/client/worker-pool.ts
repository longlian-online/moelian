/**
 * 浏览器端 Web Worker 池与像素内存预算调度器（基于 Comlink）。
 * 负责按 CPU 核数控制并发槽位、对超长条漫/超大像素图施加独占像素预算防 OOM，以及异常崩溃自愈。
 */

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
  concurrency?: number;
  maxInFlightPixels?: number;
  processorOverride?: ProcessorWorkerApi;
  createWorker?: () => Worker;
}

export interface UploadWorkerPool {
  processImage: (request: ProcessImageRequest) => Promise<ProcessImageResult>;
  processNovelDocument: (request: ProcessNovelRequest) => Promise<ProcessNovelResult>;
  getInFlightPixels: () => number;
  dispose: () => void;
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
  pixels: number;
  exclusive: boolean;
  resolve: () => void;
  reject: (error: unknown) => void;
}

/** 根据硬件逻辑核心数计算默认 Worker 并发数（留出主线程余量并夹紧在 2–4 之间）。 */
export const resolveDefaultWorkerConcurrency = (): number => {
  const cores =
    typeof globalThis.navigator !== 'undefined' &&
    typeof globalThis.navigator.hardwareConcurrency === 'number' &&
    globalThis.navigator.hardwareConcurrency > 0
      ? globalThis.navigator.hardwareConcurrency
      : DEFAULT_HARDWARE_CONCURRENCY;
  return Math.min(Math.max(cores - 1, MIN_WORKER_CONCURRENCY), MAX_WORKER_CONCURRENCY);
};

/** 创建指向 processor.worker.ts 的 ES Module Web Worker 实例。 */
const createDefaultWorker = (): Worker =>
  new Worker(new URL('./workers/processor.worker.ts', import.meta.url), {
    type: 'module',
  });

/** 为跨线程 Comlink RPC 拷贝独立 ArrayBuffer 并标记 Transferable，避免占用调用方原缓冲。 */
const prepareTransferableRequest = <TRequest extends { bytes: Uint8Array }>(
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

/**
 * 创建惰性派生 Worker 的并发处理池，统一调度图片像素预算、并发槽位与崩溃清理。
 * 支持通过 processorOverride 在无真实 Worker 的测试环境中同进程执行。
 */
export const createWorkerPool = (options: WorkerPoolOptions = {}): UploadWorkerPool => {
  const concurrency = Math.max(1, options.concurrency ?? resolveDefaultWorkerConcurrency());
  const maxInFlightPixels = options.maxInFlightPixels ?? UPLOAD_LIMITS.MAX_IN_FLIGHT_DECODE_PIXELS;
  const workerFactory = options.createWorker ?? createDefaultWorker;
  const slots: Array<WorkerSlot> = [];
  const budgetWaiters: Array<PendingBudgetWaiter> = [];
  const slotWaiters: Array<{
    resolve: () => void;
    reject: (error: unknown) => void;
  }> = [];

  let disposed = false;
  let activeTasks = 0;
  let inFlightPixels = 0;
  let exclusiveActive = false;

  /** 断言处理池尚未销毁，已销毁时立即抛出中止异常。 */
  const assertActive = (): void => {
    if (disposed) {
      throw createAbortError('上传处理池已销毁');
    }
  };

  /** 判断当前在途解码像素是否允许放行新图片任务（超长/超大像素图要求独占清空在途预算）。 */
  const canAcquireBudget = (pixels: number, exclusive: boolean): boolean => {
    if (exclusiveActive) {
      return false;
    }
    if (exclusive) {
      return inFlightPixels === 0;
    }
    return inFlightPixels === 0 || inFlightPixels + pixels <= maxInFlightPixels;
  };

  /** 像素预算释放后按队列顺序唤醒所有已满足预算条件的等待任务。 */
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

  /** 申请图片解码像素预算，超出上限或存在独占任务时挂起等待。 */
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

  /** 归还已完成任务的像素预算与独占锁，并尝试唤醒队列中的后续等待者。 */
  const releasePixelBudget = (pixels: number, exclusive: boolean): void => {
    inFlightPixels = Math.max(0, inFlightPixels - pixels);
    if (exclusive) {
      exclusiveActive = false;
    }
    drainBudgetWaiters();
  };

  /** 申请一个 Worker 并发执行槽位，达到并发上限时排队等待。 */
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

  /** 释放并发槽位并优先移交给队首等待任务。 */
  const releaseSlot = (): void => {
    const next = slotWaiters.shift();
    if (next !== undefined) {
      next.resolve();
      return;
    }
    activeTasks = Math.max(0, activeTasks - 1);
  };

  /** 终止单个异常或待回收的 Worker 槽位、释放 Comlink 代理并唤醒其崩溃竞态 Promise。 */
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

  /** 复用空闲可用 Worker 槽位，若无空闲则懒创建新 Worker 并挂载错误崩溃监听。 */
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

  /** 在并发槽位与崩溃竞态保护下执行一次处理器调用，远端调用异常时自动销毁污染槽位。 */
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

  /** 探测估算图片像素并按普通/独占预算调度至 Worker 执行转码与切片，结束必归还预算。 */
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

  /** 将小说文档解析任务调度至 Worker 执行（不占用图片像素预算，仅受槽位并发约束）。 */
  const processNovelDocument = async (request: ProcessNovelRequest): Promise<ProcessNovelResult> =>
    runWithProcessor((api, isRemote) =>
      api.processNovelDocument(prepareTransferableRequest(request, isRemote)),
    );

  /** 销毁处理池，拒绝全部排队等待者并终止所有存活 Worker 实例。 */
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
