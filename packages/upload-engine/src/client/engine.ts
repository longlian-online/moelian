import { createWorkerPool, resolveDefaultWorkerConcurrency } from './media/worker-pool.ts';
import type { UploadWorkerPool } from './media/worker-pool.ts';
import { createChapterUploadQueue } from './queue/chapter-queue.ts';
import { createAbortError } from './shared/abort.ts';
import { createTransportRetrier, defaultFormatErrorMessage } from './transport/transport.ts';
import { xhrPutObject } from './transport/xhr-put.ts';
import type { UploadEngine, UploadEngineDeps } from './types.ts';
import { prepareSingleAsset, uploadSingleAsset } from './workflows/asset-uploader.ts';
import { processMangaImageFiles, uploadPresignedObjectBatch } from './workflows/manga-pages.ts';

const DEFAULT_SIGNATURE_REFRESH_INTERVAL_MS = 60_000;
const DEFAULT_RETRY_MIN_TIMEOUT_MS = 500;

export const createUploadEngine = (deps: UploadEngineDeps): UploadEngine => {
  const transport = deps.transport;
  const putObject = transport.putObject ?? xhrPutObject;
  const monotonicNow = deps.now ?? (() => performance.now());
  const formatError = deps.formatErrorMessage ?? defaultFormatErrorMessage;
  const retryMinTimeoutMs = deps.retryMinTimeoutMs ?? DEFAULT_RETRY_MIN_TIMEOUT_MS;
  const signatureRefreshIntervalMs =
    deps.signatureRefreshIntervalMs ?? DEFAULT_SIGNATURE_REFRESH_INTERVAL_MS;
  const workerConcurrency = deps.workerConcurrency ?? resolveDefaultWorkerConcurrency();
  const retryTransportCall = createTransportRetrier({
    retryMinTimeoutMs,
    isFatalAuthError: deps.isFatalAuthError,
  });

  let workerPool: UploadWorkerPool | null = null;
  const ensureWorkerPool = (): UploadWorkerPool => {
    workerPool ??= createWorkerPool({
      concurrency: workerConcurrency,
      processorOverride: deps.processorOverride,
      createWorker: deps.createWorker,
    });
    return workerPool;
  };

  let sessionAbortController = new AbortController();

  const chapterQueue = createChapterUploadQueue({
    transport,
    putObject,
    retryTransportCall,
    ensureWorkerPool,
    workerConcurrency,
    signatureRefreshIntervalMs,
    monotonicNow,
    formatError,
    isFatalAuthError: deps.isFatalAuthError,
    onUnitCompleted: deps.onUnitCompleted,
    onJobCompleted: deps.onJobCompleted,
  });

  const resetSession = async (): Promise<void> => {
    sessionAbortController.abort(createAbortError('会话已重置'));
    sessionAbortController = new AbortController();

    await chapterQueue.reset();

    if (workerPool !== null) {
      workerPool.dispose();
      workerPool = null;
    }
  };

  const dispose = async (): Promise<void> => {
    await resetSession();
    chapterQueue.clearListeners();
  };

  return {
    enqueueChapters: chapterQueue.enqueueChapters,
    control: chapterQueue.control,
    prepareAsset: (file, options) =>
      prepareSingleAsset({ ensureWorkerPool }, file, options, sessionAbortController.signal),
    uploadAsset: (file, options) =>
      chapterQueue.trackActiveUpload(() =>
        uploadSingleAsset(
          { transport, putObject, retryTransportCall, ensureWorkerPool, monotonicNow },
          file,
          options,
          sessionAbortController.signal,
        ),
      ),
    processMangaImages: (files, options) =>
      processMangaImageFiles(
        { ensureWorkerPool, workerConcurrency },
        files,
        options,
        sessionAbortController.signal,
      ),
    uploadPresignedObjects: (items, options) =>
      chapterQueue.trackActiveUpload(() =>
        uploadPresignedObjectBatch(
          { putObject, retryTransportCall },
          items,
          options,
          sessionAbortController.signal,
        ),
      ),
    subscribe: chapterQueue.subscribe,
    getSnapshot: chapterQueue.getSnapshot,
    resetSession,
    dispose,
  };
};
