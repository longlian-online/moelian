/**
 * 客户端纯上传引擎主实现，统一编排多章节任务队列、任务控制、单资源上传、漫画改图与状态广播。
 * 不包含本地目录体检或 ZIP 导入逻辑，仅消费确定性的 ChapterUploadPlan 与显式文件列表。
 */

import PQueue from 'p-queue';
import { uuidv7 } from 'uuidv7';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { ContentType } from '@moelian/contracts/common';

import { prepareSingleAsset, uploadSingleAsset } from './asset-uploader.ts';
import { buildEngineSnapshot, buildJobCompletedEvent, isUnitCompleted } from './engine-state.ts';
import type {
  JobControlIntent,
  MutableJobState,
  MutableUnitState,
  RunAbortContext,
} from './engine-state.ts';
import { processMangaImageFiles, uploadPresignedObjectBatch } from './manga-pages.ts';
import { defaultFormatErrorMessage } from './transport.ts';
import type {
  ChapterUploadPlan,
  JobCompletedEvent,
  LazyChapterContentReader,
  PrepareAssetOptions,
  PrepareAssetResult,
  PresignedUploadObject,
  ProcessedMangaImage,
  ProcessMangaImagesOptions,
  UploadAssetOptions,
  UploadAssetResult,
  UploadEngine,
  UploadEngineDeps,
  UploadEngineSnapshot,
  UploadJobControlAction,
  UploadJobStatus,
  UploadPresignedObjectsOptions,
} from './types.ts';
import { createTransportRetrier, runChapterUploadUnit } from './unit-runner.ts';
import { createWorkerPool, resolveDefaultWorkerConcurrency } from './worker-pool.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import { createAbortError, xhrPutObject } from './xhr-put.ts';

const DEFAULT_SIGNATURE_REFRESH_INTERVAL_MS = 60_000;
const DEFAULT_RETRY_MIN_TIMEOUT_MS = 500;

/** 经函数读取并发变更的运行中止意图，避免 TS 跨 await 将其误收窄为初始 null。 */
const readRunIntent = (runContext: RunAbortContext): JobControlIntent => runContext.intent;

/** 将同一任务的 pause/resume/retry/cancel/dismiss 操作串行挂入链尾，消除并发控制竞态。 */
const enqueueJobControl = (job: MutableJobState, task: () => Promise<void>): Promise<void> => {
  const next = job.controlChain.then(task, task);
  job.controlChain = next.catch(() => undefined);
  return next;
};

/** 释放章节单元持有的大内存 Blob、在途字节记录与惰性源读取器引用。 */
const releaseUnitResources = (unit: MutableUnitState): void => {
  unit.blobs.clear();
  unit.inFlightBytes.clear();
  unit.sourceReader = undefined;
};

/** 根据上传计划单项初始化处于 queued 状态的可变章节单元对象。 */
const createInitialUnitState = (init: {
  title: string;
  contentType: ContentType;
  sortHint: number;
  totalBytes: number;
  sourceReader: LazyChapterContentReader;
}): MutableUnitState => ({
  unitClientId: uuidv7(),
  resourceId: null,
  originalProductId: null,
  title: init.title,
  contentType: init.contentType,
  sortHint: init.sortHint,
  files: [],
  blobs: new Map(),
  uploadedFileNames: new Set(),
  inFlightBytes: new Map(),
  status: 'queued',
  totalBytes: init.totalBytes,
  chapterId: null,
  pageCount: null,
  wordCount: null,
  published: false,
  error: null,
  sourceReader: init.sourceReader,
});

/**
 * 创建客户端上传引擎实例，惰性初始化 Worker 池并维护全局任务表与快照订阅者集合。
 * 通过 UploadTransport 与生命周期回调与宿主应用解耦，本身不感知 UI、路由或查询缓存。
 */
export const createUploadEngine = (deps: UploadEngineDeps): UploadEngine => {
  const transport = deps.transport;
  const putObject = transport.putObject ?? xhrPutObject;
  const now = deps.now ?? (() => Date.now());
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
  /** 按需惰性创建并复用全局 Worker 处理池，首次真实处理图片或小说时才派生 Worker。 */
  const ensureWorkerPool = (): UploadWorkerPool => {
    workerPool ??= createWorkerPool({
      concurrency: workerConcurrency,
      processorOverride: deps.processorOverride,
      createWorker: deps.createWorker,
    });
    return workerPool;
  };

  const jobs = new Map<string, MutableJobState>();
  const listeners = new Set<() => void>();

  let sessionAbortController = new AbortController();
  let activeAssetUploads = 0;

  let cachedSnapshot: UploadEngineSnapshot = buildEngineSnapshot(jobs.values(), activeAssetUploads);

  /** 重算不可变引擎快照并通知全部外部订阅监听器。 */
  const emitSnapshot = (): void => {
    cachedSnapshot = buildEngineSnapshot(jobs.values(), activeAssetUploads);
    for (const listener of listeners) {
      listener();
    }
  };

  /** 构造任务终态事件并通知宿主应用的 onJobCompleted 回调。 */
  const emitJobCompleted = (job: MutableJobState, status: JobCompletedEvent['status']): void => {
    deps.onJobCompleted?.(buildJobCompletedEvent(job, status));
  };

  const unitRunnerDeps = {
    transport,
    putObject,
    retryTransportCall,
    ensureWorkerPool,
    workerConcurrency,
    signatureRefreshIntervalMs,
    now,
    emitState: emitSnapshot,
    onUnitCompleted: deps.onUnitCompleted,
  };

  /**
   * 在单章串行队列中依次执行任务内未完成的章节单元，区分正常失败、致命鉴权失效与外部控制中止。
   * 仅在自然跑完时收敛为 completed / partial-failed / failed 终态，pause/cancel/reset 由控制入口单出口收口。
   */
  const runJob = (job: MutableJobState): Promise<void> => {
    const runContext: RunAbortContext = {
      intent: null,
      controller: new AbortController(),
    };
    job.activeRunContext = runContext;
    job.fatalAuthError = false;
    job.status = 'running';
    emitSnapshot();

    const promise = (async () => {
      const chapterQueue = new PQueue({ concurrency: 1 });
      const tasks = job.units.map((unit) =>
        chapterQueue.add(async () => {
          if (readRunIntent(runContext) !== null || job.fatalAuthError) {
            return;
          }
          if (isUnitCompleted(unit) || unit.status === 'failed') {
            return;
          }
          try {
            await runChapterUploadUnit(unitRunnerDeps, job, unit, runContext.controller.signal);
          } catch (error: unknown) {
            const intent = readRunIntent(runContext);
            if (intent === 'reset') {
              return;
            }
            if (intent === 'pause') {
              unit.inFlightBytes.clear();
              if (!isUnitCompleted(unit)) {
                unit.status = 'queued';
              }
              return;
            }
            if (intent === 'cancel') {
              releaseUnitResources(unit);
              if (!isUnitCompleted(unit)) {
                unit.status = 'cancelled';
              }
              return;
            }

            unit.inFlightBytes.clear();
            unit.status = 'failed';
            unit.error = formatError(error);
            if (deps.isFatalAuthError?.(error) === true) {
              job.fatalAuthError = true;
              job.error = unit.error;
              runContext.controller.abort(error);
            }
            emitSnapshot();
          }
        }),
      );

      await Promise.all(tasks);

      // pause / cancel / reset 的终态更新由对应控制入口单出口完成，避免重复发布。
      if (readRunIntent(runContext) !== null) {
        return;
      }

      const completedCount = job.units.filter(isUnitCompleted).length;
      const failedCount = job.units.filter((unit) => unit.status === 'failed').length;

      let finalStatus: Extract<UploadJobStatus, 'completed' | 'partial-failed' | 'failed'>;
      if (completedCount === job.units.length && failedCount === 0) {
        finalStatus = 'completed';
        job.error = null;
        job.status = finalStatus;
      } else {
        finalStatus = completedCount > 0 && failedCount > 0 ? 'partial-failed' : 'failed';
        job.error =
          job.units.find((unit) => unit.error !== null)?.error ??
          (finalStatus === 'partial-failed' ? '部分章节上传失败' : '上传失败');
        job.status = finalStatus;
      }

      emitSnapshot();
      emitJobCompleted(job, finalStatus);
    })().finally(() => {
      if (job.activeRunContext === runContext) {
        job.activeRunContext = null;
      }
      if (job.activeRun === promise) {
        job.activeRun = null;
      }
    });

    job.activeRun = promise;
    return promise;
  };

  /** 校验确定性章节上传计划，登记新任务并异步启动执行，立即返回任务 jobId。 */
  const enqueueChapters = async (plan: ChapterUploadPlan): Promise<string> => {
    if (plan.chapters.length === 0) {
      throw new Error('请至少选择 1 个待上传章节');
    }
    if (plan.replaceChapterId !== undefined && plan.chapters.length !== 1) {
      throw new Error('单章替换模式仅允许提交 1 个章节');
    }
    if (plan.chapters.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
      throw new Error(
        `选中章节数超过单次导入上限（最多 ${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT} 章）`,
      );
    }

    const units = plan.chapters.map((chapter) => createInitialUnitState(chapter));
    const jobId = uuidv7();
    const job: MutableJobState = {
      jobId,
      sourceBundleName: plan.sourceBundleName ?? null,
      workId: plan.workId,
      replaceChapterId: plan.replaceChapterId ?? null,
      autoPublish: plan.autoPublish ?? false,
      publishWork: plan.publishWork ?? false,
      createdAt: now(),
      status: 'queued',
      error: null,
      fatalAuthError: false,
      activeRunContext: null,
      activeRun: null,
      controlChain: Promise.resolve(),
      units,
    };

    jobs.set(jobId, job);
    emitSnapshot();
    void runJob(job);
    return jobId;
  };

  /**
   * 串行执行指定任务的生命周期控制：pause / resume / retry / cancel / dismiss。
   * 暂停与取消会先等待当前活跃执行波次彻底退出后再更新终态与释放资源，保证状态机不乱序。
   */
  const control = async (jobId: string, action: UploadJobControlAction): Promise<void> => {
    const job = jobs.get(jobId);
    if (job === undefined) {
      return;
    }

    await enqueueJobControl(job, async () => {
      if (jobs.get(jobId) !== job) {
        return;
      }

      switch (action) {
        case 'pause': {
          if (job.status !== 'queued' && job.status !== 'running') {
            return;
          }
          if (job.activeRunContext !== null) {
            job.activeRunContext.intent = 'pause';
            job.activeRunContext.controller.abort(createAbortError('任务已暂停'));
          }
          if (job.activeRun !== null) {
            await job.activeRun;
          }
          if (jobs.get(jobId) !== job) {
            return;
          }
          job.status = 'paused';
          emitSnapshot();
          return;
        }

        case 'resume': {
          if (job.status !== 'paused') {
            return;
          }
          void runJob(job);
          return;
        }

        case 'retry': {
          if (job.status !== 'partial-failed' && job.status !== 'failed') {
            return;
          }
          let resetCount = 0;
          for (const unit of job.units) {
            if (unit.status === 'failed') {
              unit.status = 'queued';
              unit.error = null;
              unit.inFlightBytes.clear();
              resetCount += 1;
            }
          }
          if (resetCount === 0) {
            return;
          }
          job.error = null;
          emitSnapshot();
          void runJob(job);
          return;
        }

        case 'cancel': {
          if (job.status !== 'queued' && job.status !== 'running' && job.status !== 'paused') {
            return;
          }
          if (job.activeRunContext !== null) {
            job.activeRunContext.intent = 'cancel';
            job.activeRunContext.controller.abort(createAbortError('任务已取消'));
          }
          if (job.activeRun !== null) {
            await job.activeRun;
          }
          if (jobs.get(jobId) !== job) {
            return;
          }

          for (const unit of job.units) {
            releaseUnitResources(unit);
            if (!isUnitCompleted(unit) && unit.status !== 'failed') {
              unit.status = 'cancelled';
            }
          }
          job.status = 'cancelled';
          emitSnapshot();
          emitJobCompleted(job, 'cancelled');
          return;
        }

        case 'dismiss': {
          if (job.status === 'queued' || job.status === 'running') {
            return;
          }
          for (const unit of job.units) {
            releaseUnitResources(unit);
          }
          jobs.delete(job.jobId);
          emitSnapshot();
          return;
        }

        default: {
          const exhaustive: never = action;
          throw new Error(`不支持的任务控制动作：${String(exhaustive)}`);
        }
      }
    });
  };

  /** 追踪独立单资源或批量预签直传的在途计数，用于驱动页面离开拦截与胶囊活跃态。 */
  const trackActiveAssetUpload = async <T>(work: () => Promise<T>): Promise<T> => {
    activeAssetUploads += 1;
    emitSnapshot();
    try {
      return await work();
    } finally {
      activeAssetUploads = Math.max(0, activeAssetUploads - 1);
      emitSnapshot();
    }
  };

  /** 本地预处理单张静态资源（裁剪/旋转/转 WebP），绑定全局会话中止信号。 */
  const prepareAsset = (file: File, options: PrepareAssetOptions): Promise<PrepareAssetResult> =>
    prepareSingleAsset({ ensureWorkerPool, now }, file, options, sessionAbortController.signal);

  /** 执行单张静态资源完整上传并计入活跃上传追踪。 */
  const uploadAsset = (file: File, options: UploadAssetOptions): Promise<UploadAssetResult> =>
    trackActiveAssetUpload(() =>
      uploadSingleAsset(
        { transport, putObject, retryTransportCall, ensureWorkerPool, now },
        file,
        options,
        sessionAbortController.signal,
      ),
    );

  /** 批量并发预处理漫画页面图片（供单章理图编辑弹窗调用）。 */
  const processMangaImages = (
    files: Array<File>,
    options?: ProcessMangaImagesOptions,
  ): Promise<Array<ProcessedMangaImage>> =>
    processMangaImageFiles(
      { ensureWorkerPool, workerConcurrency },
      files,
      options,
      sessionAbortController.signal,
    );

  /** 批量直传已预签名的对象列表并计入活跃上传追踪。 */
  const uploadPresignedObjects = (
    items: Array<PresignedUploadObject>,
    options?: UploadPresignedObjectsOptions,
  ): Promise<void> =>
    trackActiveAssetUpload(() =>
      uploadPresignedObjectBatch(
        { putObject, retryTransportCall },
        items,
        options,
        sessionAbortController.signal,
      ),
    );

  /**
   * 彻底重置当前上传会话：中止所有单资源与章节任务、等待在途波次退出、释放缓冲并销毁 Worker 池。
   * 用于用户登出或切换账号场景，重置后会生成全新 AbortController 并广播空快照。
   */
  const resetSession = async (): Promise<void> => {
    sessionAbortController.abort(createAbortError('会话已重置'));
    sessionAbortController = new AbortController();

    const activeRuns: Array<Promise<void>> = [];
    for (const job of jobs.values()) {
      if (job.activeRunContext !== null) {
        job.activeRunContext.intent = 'reset';
        job.activeRunContext.controller.abort(createAbortError('会话已重置'));
      }
      if (job.activeRun !== null) {
        activeRuns.push(job.activeRun);
      }
    }
    if (activeRuns.length > 0) {
      await Promise.allSettled(activeRuns);
    }

    for (const job of jobs.values()) {
      for (const unit of job.units) {
        releaseUnitResources(unit);
      }
    }
    jobs.clear();

    if (workerPool !== null) {
      workerPool.dispose();
      workerPool = null;
    }

    emitSnapshot();
  };

  /** 重置会话并清空所有外部订阅监听器，彻底关闭上传引擎实例。 */
  const dispose = async (): Promise<void> => {
    await resetSession();
    listeners.clear();
  };

  /** 注册快照变更监听器并返回幂等的取消订阅函数。 */
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  /** 返回当前缓存的不可变引擎状态快照。 */
  const getSnapshot = (): UploadEngineSnapshot => cachedSnapshot;

  return {
    enqueueChapters,
    control,
    prepareAsset,
    uploadAsset,
    processMangaImages,
    uploadPresignedObjects,
    subscribe,
    getSnapshot,
    resetSession,
    dispose,
  };
};
