import PQueue from 'p-queue';
import { uuidv7 } from 'uuidv7';

import { ContentType, UPLOAD_LIMITS } from '@moelian/contracts/common';

import { prepareSingleAsset, uploadSingleAsset } from './asset-uploader.ts';
import {
  buildEngineSnapshot,
  buildJobCompletedEvent,
  isUnitCompleted,
  toBlobFromBytes,
} from './engine-state.ts';
import type {
  JobControlIntent,
  MutableJobState,
  MutableUnitState,
  RunAbortContext,
} from './engine-state.ts';
import { processMangaImageFiles, uploadPresignedObjectBatch } from './manga-pages.ts';
import { inspectUploadInput } from './paradigms.ts';
import type { InspectionSessionData } from './paradigms.ts';
import { defaultFormatErrorMessage } from './transport.ts';
import { splitTxtWithRegex } from './txt-split.ts';
import type {
  CommitSelection,
  InspectionContext,
  InspectionResult,
  JobCompletedEvent,
  PrepareAssetOptions,
  PrepareAssetResult,
  PresignedUploadObject,
  ProcessedMangaImage,
  ProcessMangaImagesOptions,
  TxtSplitPreview,
  UploadAssetOptions,
  UploadAssetResult,
  UploadEngine,
  UploadEngineDeps,
  UploadEngineSnapshot,
  UploadInputSource,
  UploadJobControlAction,
  UploadJobStatus,
  UploadPresignedObjectsOptions,
} from './types.ts';
import { createTransportRetrier, runChapterUploadUnit } from './unit-runner.ts';
import type { LazyChapterContentReader } from './vfs.ts';
import { createWorkerPool, resolveDefaultWorkerConcurrency } from './worker-pool.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import { createAbortError, xhrPutObject } from './xhr-put.ts';

const DEFAULT_SIGNATURE_REFRESH_INTERVAL_MS = 60_000;
const DEFAULT_RETRY_MIN_TIMEOUT_MS = 500;

const submissionExt = /\.(?:txt|docx)$/iu;
const MAX_INSPECTION_SESSIONS = 20;
const TEXT_ENCODER = new TextEncoder();

const createInMemoryTxtChapterReader = (title: string, text: string): LazyChapterContentReader => {
  const bytes = TEXT_ENCODER.encode(text);
  const fileName = `${title}.txt`;
  return {
    open: async () => ({
      entries: [
        {
          name: fileName,
          relativePath: fileName,
          size: bytes.byteLength,
          readBytes: async () => bytes,
          readBlob: async () => toBlobFromBytes(bytes, 'text/plain; charset=utf-8'),
        },
      ],
      close: async () => undefined,
    }),
  };
};

// 经函数读取并发变更的运行中止意图，避免 TS 跨 await 将其误收窄为初始 null。
const readRunIntent = (runContext: RunAbortContext): JobControlIntent => runContext.intent;

const enqueueJobControl = (job: MutableJobState, task: () => Promise<void>): Promise<void> => {
  const next = job.controlChain.then(task, task);
  job.controlChain = next.catch(() => undefined);
  return next;
};

const releaseUnitResources = (unit: MutableUnitState): void => {
  unit.blobs.clear();
  unit.inFlightBytes.clear();
  unit.sourceReader = undefined;
};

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
  const ensureWorkerPool = (): UploadWorkerPool => {
    workerPool ??= createWorkerPool({
      concurrency: workerConcurrency,
      processorOverride: deps.processorOverride,
      createWorker: deps.createWorker,
    });
    return workerPool;
  };

  const inspectionSessions = new Map<string, InspectionSessionData>();
  const jobs = new Map<string, MutableJobState>();
  const listeners = new Set<() => void>();

  let sessionAbortController = new AbortController();
  let activeAssetUploads = 0;

  let cachedSnapshot: UploadEngineSnapshot = buildEngineSnapshot(jobs.values(), activeAssetUploads);

  const emitSnapshot = (): void => {
    cachedSnapshot = buildEngineSnapshot(jobs.values(), activeAssetUploads);
    for (const listener of listeners) {
      listener();
    }
  };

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

  const inspect = async (
    input: UploadInputSource,
    context: InspectionContext,
  ): Promise<InspectionResult> => {
    const inspectionId = uuidv7();
    const { result, session } = await inspectUploadInput(inspectionId, input, context);
    if ('submit' in transport) {
      if (
        context.contentType === ContentType.Novel &&
        result.items.some((i) => !submissionExt.test(i.rawSourceName))
      )
        throw new Error('投稿章节仅支持 TXT 和 DOCX');
      if (result.totalBytes > 100 * 1024 * 1024) throw new Error('每批文件不能超过 100 MB');
      if (!result.canCommit) throw new Error(result.errors[0]?.message ?? '没有可上传的章节');
    }
    while (inspectionSessions.size >= MAX_INSPECTION_SESSIONS) {
      const oldestKey = inspectionSessions.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      inspectionSessions.delete(oldestKey);
    }
    inspectionSessions.set(inspectionId, session);
    return result;
  };

  const previewTxtSplit = async (
    inspectionId: string,
    pattern: string,
  ): Promise<TxtSplitPreview> => {
    const session = inspectionSessions.get(inspectionId);
    if (session?.txtSplitSource === undefined) {
      throw new Error('当前体检会话不支持 TXT 正则分章预览');
    }
    const source = session.txtSplitSource;
    const outcome = splitTxtWithRegex(
      source.fullText,
      source.sourceFileName,
      source.detectedEncoding,
      pattern,
    );
    inspectionSessions.set(inspectionId, {
      ...session,
      txtSplitSource: {
        ...source,
        currentPattern: pattern,
      },
    });
    return outcome.preview;
  };

  const commit = async (inspectionId: string, selection: CommitSelection): Promise<string> => {
    const session = inspectionSessions.get(inspectionId);
    if (session === undefined) {
      throw new Error('体检会话不存在或已提交');
    }
    if (!session.canCommit) {
      throw new Error('当前体检存在阻断错误，无法提交上传');
    }

    const uniqueSelectedIds = [...new Set(selection.selectedItemIds)];
    if (uniqueSelectedIds.length === 0) {
      throw new Error('请至少选择 1 个待上传章节');
    }

    const selectedEntries = uniqueSelectedIds.map((itemId) => {
      const entry = session.items.get(itemId);
      if (entry === undefined) {
        throw new Error(`未找到选中的章节项：${itemId}`);
      }
      return entry;
    });

    const submission = 'submit' in transport;
    const autoPublish = !submission && (selection.autoPublish ?? false);
    const publishWork = !submission && (selection.publishWork ?? false);

    if (session.context.replaceChapterId !== undefined && selectedEntries.length !== 1) {
      throw new Error('单章替换模式仅允许提交 1 个章节');
    }

    const units: Array<MutableUnitState> = [];
    const txtSource = session.txtSplitSource;
    const isLongTxtSplit =
      selection.splitTxt !== false &&
      txtSource !== undefined &&
      selectedEntries.length === 1 &&
      selectedEntries[0]?.item.itemId === txtSource.itemId;

    if (isLongTxtSplit) {
      const effectivePattern = selection.txtSplitRegex ?? txtSource.currentPattern;
      const splitResult = splitTxtWithRegex(
        txtSource.fullText,
        txtSource.sourceFileName,
        txtSource.detectedEncoding,
        effectivePattern,
      );
      if (!splitResult.preview.isValidPattern) {
        throw new Error(`正则分章规则无效：${splitResult.preview.patternError ?? '语法错误'}`);
      }
      if (splitResult.chapters.length === 0) {
        throw new Error('未能从文本中切分出有效章节');
      }
      const indices = selection.txtChapterIndices ? new Set(selection.txtChapterIndices) : null;
      const chapters = indices
        ? splitResult.chapters.filter((c) => indices.has(c.index))
        : splitResult.chapters;
      if (chapters.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
        throw new Error(
          `正则切分章节数（${chapters.length}）超过单次导入上限（${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT}）`,
        );
      }

      for (const chapter of chapters) {
        units.push(
          createInitialUnitState({
            title: chapter.title,
            contentType: ContentType.Novel,
            sortHint: chapter.index,
            totalBytes: TEXT_ENCODER.encode(chapter.text).byteLength,
            sourceReader: createInMemoryTxtChapterReader(chapter.title, chapter.text),
          }),
        );
      }
    } else {
      if (selectedEntries.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
        throw new Error(
          `选中章节数超过单次导入上限（最多 ${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT} 章）`,
        );
      }

      for (const entry of selectedEntries) {
        let resolvedReader = entry.reader;
        if (entry.conflictSources !== undefined) {
          const choice =
            selection.conflictResolution?.perConflictId?.[entry.conflictSources.conflictId] ??
            selection.conflictResolution?.global;
          if (choice === undefined) {
            throw new Error(
              `章节「${entry.item.title}」同时存在 .txt 与 .docx，提交前请明确选择保留格式`,
            );
          }
          resolvedReader =
            choice === 'txt' ? entry.conflictSources.txtReader : entry.conflictSources.docxReader;
        }

        units.push(
          createInitialUnitState({
            title: entry.item.title,
            contentType: entry.item.contentType,
            sortHint: entry.item.sortHint,
            totalBytes: entry.item.totalBytes,
            sourceReader: resolvedReader,
          }),
        );
      }
    }

    if (!units.length) throw new Error('请至少选择一章');
    if (submission && new Set(units.map((u) => u.title)).size !== units.length)
      throw new Error('同名章节请只选择一份');
    const jobId = uuidv7();
    const job: MutableJobState = {
      jobId,
      sourceBundleName: session.sourceBundleName ?? null,
      workId: session.context.workId,
      replaceChapterId: session.context.replaceChapterId ?? null,
      autoPublish,
      publishWork,
      createdAt: now(),
      status: 'queued',
      error: null,
      fatalAuthError: false,
      activeRunContext: null,
      activeRun: null,
      controlChain: Promise.resolve(),
      units,
    };

    inspectionSessions.delete(inspectionId);
    jobs.set(jobId, job);
    emitSnapshot();
    void runJob(job);
    return jobId;
  };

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

  const prepareAsset = (file: File, options: PrepareAssetOptions): Promise<PrepareAssetResult> =>
    prepareSingleAsset({ ensureWorkerPool, now }, file, options, sessionAbortController.signal);

  const uploadAsset = (file: File, options: UploadAssetOptions): Promise<UploadAssetResult> =>
    trackActiveAssetUpload(() => {
      if ('submit' in transport) throw new Error('投稿只允许上传章节');
      return uploadSingleAsset(
        { transport, putObject, retryTransportCall, ensureWorkerPool, now },
        file,
        options,
        sessionAbortController.signal,
      );
    });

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
    inspectionSessions.clear();
    jobs.clear();

    if (workerPool !== null) {
      workerPool.dispose();
      workerPool = null;
    }

    emitSnapshot();
  };

  const dispose = async (): Promise<void> => {
    await resetSession();
    listeners.clear();
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = (): UploadEngineSnapshot => cachedSnapshot;

  return {
    inspect,
    previewTxtSplit,
    commit,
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
