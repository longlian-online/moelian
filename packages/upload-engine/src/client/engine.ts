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

/**
 * 创建浏览器端上传引擎实例（`@moelian/upload-engine/client` 核心入口）。
 *
 * 作为服务于管理后台的深模块组合根，内部整合了四套互不耦合的能力并对外暴露扁平 API：
 * - **多章直传队列**（`enqueueChapters` / `control`）：任务内单章串行预处理与提交、章内 3 路并发 XHR `PUT` 直传对象存储、
 *   每页传完即时释放内存 `Blob`、超 60 秒单飞续签预签名地址，以及 `Pending` 过期自动重建重试；
 * - **单图资产工作流**（`prepareAsset` / `uploadAsset`）：封面、头像等单图裁切旋转编码与合规静态 WebP 零重编直传；
 * - **漫画在线理图辅助**（`processMangaImages` / `uploadPresignedObjects`）：批量转码切片新增页并并发直传预签名槽位；
 * - **响应式领域快照**（`subscribe` / `getSnapshot`）：引用稳定的不可变快照，可直接接入 React `useSyncExternalStore`。
 *
 * 底层 Web Worker 池（2–4 线程、8,000 万像素在途内存预算）采用懒创建策略，仅在首次执行媒体预处理时派生；
 * 切换账号或清空后台状态时调用 `resetSession()`（复用 Worker 池），彻底销毁引擎时调用 `dispose()`。
 *
 * @param deps 传输端口、鉴权判定、回调与运行时调优参数
 * @returns 扁平上传引擎门面实例
 *
 * @example
 * ```ts
 * const engine = createUploadEngine({
 *   transport: createOrpcUploadTransport(),
 *   isFatalAuthError: (err) => isUnauthorizedError(err),
 *   onUnitCompleted: ({ workId, chapterId }) => {
 *     void queryClient.invalidateQueries({ queryKey: ['chapters', workId, chapterId] });
 *   },
 * });
 *
 * const jobId = await engine.enqueueChapters(plan);
 * const unsubscribe = engine.subscribe(() => {
 *   console.log(engine.getSnapshot().hasActiveUploads);
 * });
 * ```
 */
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
