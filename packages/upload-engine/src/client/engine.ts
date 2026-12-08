import PQueue from 'p-queue';
import { uuidv7 } from 'uuidv7';

import { ContentType, UPLOAD_LIMITS } from '@moelian/contracts/common';

import { uploadSingleAsset } from './asset-uploader.ts';
import {
  buildEngineSnapshot,
  buildJobCompletedEvent,
  isUnitCompleted,
  toBlobFromBytes,
  toPersistedJobRecord,
} from './engine-state.ts';
import type {
  JobControlIntent,
  MutableJobState,
  MutableUnitState,
  RunAbortContext,
} from './engine-state.ts';
import { createUploadIdbStore } from './idb-store.ts';
import type { UploadIdbStore } from './idb-store.ts';
import { createUploadOpfsStore, hasBrowserOpfsApi } from './opfs-store.ts';
import type { UploadOpfsStore } from './opfs-store.ts';
import { appendStagingUnitPages } from './page-appender.ts';
import { inspectUploadInput } from './paradigms.ts';
import type { InspectionSessionData } from './paradigms.ts';
import { defaultFormatErrorMessage } from './transport.ts';
import { splitTxtWithRegex } from './txt-split.ts';
import type {
  AppendStagingPagesOptions,
  AppendStagingPagesResult,
  CommitSelection,
  InspectionContext,
  InspectionResult,
  JobCompletedEvent,
  TxtSplitPreview,
  UploadAssetOptions,
  UploadAssetResult,
  UploadEngine,
  UploadEngineDeps,
  UploadEngineSnapshot,
  UploadInputSource,
  UploadJobControlAction,
  UploadJobStatus,
} from './types.ts';
import { createTransportRetrier, runStagingUnit } from './unit-runner.ts';
import type { LazyChapterContentReader } from './vfs.ts';
import { createWorkerPool, resolveDefaultWorkerConcurrency } from './worker-pool.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import { createAbortError, xhrPutObject } from './xhr-put.ts';

const DEFAULT_SIGNATURE_REFRESH_INTERVAL_MS = 60_000;
const DEFAULT_RETRY_MIN_TIMEOUT_MS = 500;
const DEFAULT_SESSION_NAMESPACE = 'default';
const MAX_INSPECTION_SESSIONS = 20;
const TEXT_ENCODER = new TextEncoder();
const LOST_OPFS_CACHE_MESSAGE = '本地断点缓存已丢失，请重新选择原文件上传';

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

const detectInitialOpfsHint = (injectedStore: UploadOpfsStore | undefined): boolean =>
  injectedStore !== undefined || hasBrowserOpfsApi();

// 经函数读取并发变更的运行中止意图，避免 TS 跨 await 将其误收窄为初始 null。
const readRunIntent = (runContext: RunAbortContext): JobControlIntent => runContext.intent;

const enqueueJobControl = (job: MutableJobState, task: () => Promise<void>): Promise<void> => {
  const next = job.controlChain.then(task, task);
  job.controlChain = next.catch(() => undefined);
  return next;
};

const createInitialUnitState = (init: {
  readonly title: string;
  readonly contentType: ContentType;
  readonly sortHint: number;
  readonly suggestedMeta?: MutableUnitState['suggestedMeta'];
  readonly totalBytes: number;
  readonly flaggedTailPageCount: number;
  readonly sourceReader: LazyChapterContentReader;
}): MutableUnitState => ({
  unitClientId: uuidv7(),
  requestId: uuidv7(),
  stagingUnitId: null,
  version: null,
  title: init.title,
  contentType: init.contentType,
  sortHint: init.sortHint,
  suggestedMeta: init.suggestedMeta,
  sealed: false,
  opfsStaged: false,
  files: [],
  uploadedFileNames: new Set(),
  inFlightBytes: new Map(),
  status: 'queued',
  totalBytes: init.totalBytes,
  flaggedTailPageCount: init.flaggedTailPageCount,
  chapterId: null,
  pageCount: null,
  wordCount: null,
  published: false,
  needsReselect: false,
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
  const idbStore: UploadIdbStore = deps.idbStore ?? createUploadIdbStore();
  const opfsStore: UploadOpfsStore = deps.opfsStore ?? createUploadOpfsStore();
  const retryTransportCall = createTransportRetrier({
    retryMinTimeoutMs,
    isFatalAuthError: deps.isFatalAuthError,
  });

  const getNamespace = (): string => {
    const raw = deps.getSessionNamespace?.().trim();
    return raw !== undefined && raw.length > 0 ? raw : DEFAULT_SESSION_NAMESPACE;
  };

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
  let sessionEpoch = 0;
  let activeAssetUploads = 0;
  let opfsAvailable = detectInitialOpfsHint(deps.opfsStore);
  let opfsProbed = false;

  let cachedSnapshot: UploadEngineSnapshot = buildEngineSnapshot(
    jobs.values(),
    activeAssetUploads,
    opfsAvailable,
  );

  const emitSnapshot = (): void => {
    cachedSnapshot = buildEngineSnapshot(jobs.values(), activeAssetUploads, opfsAvailable);
    for (const listener of listeners) {
      listener();
    }
  };

  const commitJobState = async (
    job: MutableJobState,
    options?: { readonly persist?: boolean },
  ): Promise<void> => {
    if (options?.persist === true) {
      await idbStore.putJob(toPersistedJobRecord(job));
    }
    emitSnapshot();
  };

  const emitJobCompleted = (job: MutableJobState, status: JobCompletedEvent['status']): void => {
    deps.onJobCompleted?.(buildJobCompletedEvent(job, status));
  };

  const ensureOpfsAvailabilityProbed = async (): Promise<void> => {
    const available = await opfsStore.isAvailable();
    if (!opfsProbed || available !== opfsAvailable) {
      opfsProbed = true;
      opfsAvailable = available;
      emitSnapshot();
    }
  };

  const unitRunnerDeps = {
    transport,
    putObject,
    retryTransportCall,
    opfsStore,
    ensureWorkerPool,
    workerConcurrency,
    signatureRefreshIntervalMs,
    now,
    commitUnitState: commitJobState,
    onUnitSealed: deps.onUnitSealed,
    onUnitPromoted: deps.onUnitPromoted,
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
          if (isUnitCompleted(unit, job.autoPromote) || unit.status === 'failed') {
            return;
          }
          try {
            await runStagingUnit(unitRunnerDeps, job, unit, runContext.controller.signal);
          } catch (error: unknown) {
            const intent = readRunIntent(runContext);
            if (intent === 'reset') {
              // 会话重置/模拟崩溃：保留 IDB 与 OPFS 检查点原样退出，不污染单元状态。
              return;
            }
            if (intent === 'pause') {
              unit.inFlightBytes.clear();
              if (!isUnitCompleted(unit, job.autoPromote)) {
                unit.status = unit.sealed ? 'ready' : 'queued';
              }
              return;
            }
            if (intent === 'cancel') {
              unit.inFlightBytes.clear();
              if (!isUnitCompleted(unit, job.autoPromote)) {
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
            await commitJobState(job, { persist: true });
          }
        }),
      );

      await Promise.all(tasks);

      // pause / cancel / reset 的终态落盘与快照发布由对应控制入口单出口完成，避免重复记账。
      if (readRunIntent(runContext) !== null) {
        return;
      }

      const completedCount = job.units.filter((unit) =>
        isUnitCompleted(unit, job.autoPromote),
      ).length;
      const failedCount = job.units.filter((unit) => unit.status === 'failed').length;

      let finalStatus: Extract<UploadJobStatus, 'completed' | 'partial-failed' | 'failed'>;
      if (completedCount === job.units.length && failedCount === 0) {
        finalStatus = 'completed';
        job.error = null;
        job.status = finalStatus;
        await idbStore.deleteJob(job.jobId);
      } else {
        finalStatus = completedCount > 0 && failedCount > 0 ? 'partial-failed' : 'failed';
        job.error =
          job.units.find((unit) => unit.error !== null)?.error ??
          (finalStatus === 'partial-failed' ? '部分章节上传失败' : '上传失败');
        job.status = finalStatus;
        await idbStore.putJob(toPersistedJobRecord(job));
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
    const commitEpoch = sessionEpoch;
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

    const autoPromote = selection.autoPromote ?? false;
    const autoPublish = selection.autoPublish ?? false;
    const publishWork = selection.publishWork ?? false;

    if (autoPromote && session.context.mode !== 'work') {
      throw new Error('仅单作品模式支持自动转正入库');
    }
    if ((autoPublish || publishWork) && !(session.context.mode === 'work' && autoPromote)) {
      throw new Error('开启自动发布或作品上架必须同时启用自动转正');
    }
    if (
      session.context.mode === 'work' &&
      session.context.replaceChapterId !== undefined &&
      selectedEntries.length !== 1
    ) {
      throw new Error('单章替换模式仅允许提交 1 个章节');
    }

    const units: Array<MutableUnitState> = [];
    const txtSource = session.txtSplitSource;
    const isLongTxtSplit =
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
      if (splitResult.chapters.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
        throw new Error(
          `正则切分章节数（${splitResult.chapters.length}）超过单次导入上限（${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT}）`,
        );
      }

      for (const chapter of splitResult.chapters) {
        units.push(
          createInitialUnitState({
            title: chapter.title,
            contentType: ContentType.Novel,
            sortHint: chapter.index,
            totalBytes: TEXT_ENCODER.encode(chapter.text).byteLength,
            flaggedTailPageCount: 0,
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
            suggestedMeta: entry.item.suggestedMeta,
            totalBytes: entry.item.totalBytes,
            flaggedTailPageCount: entry.item.flaggedTailPageCount,
            sourceReader: resolvedReader,
          }),
        );
      }
    }

    await ensureOpfsAvailabilityProbed();
    if (commitEpoch !== sessionEpoch) {
      throw createAbortError('会话已重置');
    }

    const jobId = uuidv7();
    const namespace = getNamespace();
    const batchKey = session.context.mode === 'inbox' || units.length > 1 ? uuidv7() : null;
    const job: MutableJobState = {
      jobId,
      namespace,
      mode: session.context.mode,
      batchKey,
      sourceBundleName: session.sourceBundleName ?? null,
      workId: session.context.mode === 'work' ? session.context.workId : null,
      replaceChapterId:
        session.context.mode === 'work' ? (session.context.replaceChapterId ?? null) : null,
      autoPromote,
      autoPublish,
      publishWork,
      createdAt: now(),
      status: 'queued',
      restored: false,
      error: null,
      fatalAuthError: false,
      activeRunContext: null,
      activeRun: null,
      controlChain: Promise.resolve(),
      units,
    };

    inspectionSessions.delete(inspectionId);
    await idbStore.putJob(toPersistedJobRecord(job));
    if (commitEpoch !== sessionEpoch) {
      await idbStore.deleteJob(jobId).catch(() => undefined);
      throw createAbortError('会话已重置');
    }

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
          await commitJobState(job, { persist: true });
          return;
        }

        case 'resume': {
          if (job.status !== 'paused') {
            return;
          }
          job.restored = false;
          void runJob(job);
          return;
        }

        case 'retry': {
          if (job.status !== 'partial-failed' && job.status !== 'failed') {
            return;
          }
          let resetCount = 0;
          for (const unit of job.units) {
            if (unit.status === 'failed' && !unit.needsReselect) {
              unit.status = unit.sealed ? 'ready' : 'queued';
              unit.error = null;
              unit.inFlightBytes.clear();
              resetCount += 1;
            }
          }
          if (resetCount === 0) {
            return;
          }
          job.restored = false;
          job.error = null;
          await idbStore.putJob(toPersistedJobRecord(job));
          if (jobs.get(jobId) !== job) {
            return;
          }
          void runJob(job);
          return;
        }

        case 'cancel': {
          if (job.status !== 'queued' && job.status !== 'running' && job.status !== 'paused') {
            return;
          }
          job.restored = false;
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

          const discardPromises: Array<Promise<unknown>> = [];
          for (const unit of job.units) {
            if (
              unit.stagingUnitId !== null &&
              !unit.sealed &&
              unit.status !== 'ready' &&
              unit.status !== 'promoted'
            ) {
              discardPromises.push(
                transport.discardStagingUnit(unit.stagingUnitId).catch(() => undefined),
              );
            }
            discardPromises.push(
              opfsStore.deleteUnit(job.namespace, unit.unitClientId).catch(() => undefined),
            );
            if (!isUnitCompleted(unit, job.autoPromote) && unit.status !== 'failed') {
              unit.status = 'cancelled';
              unit.inFlightBytes.clear();
            }
            unit.opfsStaged = false;
          }
          await Promise.all(discardPromises);
          await idbStore.deleteJob(job.jobId);
          if (jobs.get(jobId) !== job) {
            return;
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
          await Promise.all(
            job.units.map((unit) =>
              opfsStore.deleteUnit(job.namespace, unit.unitClientId).catch(() => undefined),
            ),
          );
          await idbStore.deleteJob(job.jobId);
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

  const uploadAsset = async (
    file: File,
    options: UploadAssetOptions,
  ): Promise<UploadAssetResult> => {
    activeAssetUploads += 1;
    emitSnapshot();
    try {
      return await uploadSingleAsset(
        { transport, putObject, retryTransportCall, ensureWorkerPool, now },
        file,
        options,
        sessionAbortController.signal,
      );
    } finally {
      activeAssetUploads = Math.max(0, activeAssetUploads - 1);
      emitSnapshot();
    }
  };

  const appendStagingPages = async (
    unitId: string,
    input: UploadInputSource,
    options: AppendStagingPagesOptions,
  ): Promise<AppendStagingPagesResult> => {
    activeAssetUploads += 1;
    emitSnapshot();
    try {
      return await appendStagingUnitPages(
        { transport, putObject, retryTransportCall, ensureWorkerPool, workerConcurrency },
        unitId,
        input,
        options,
        sessionAbortController.signal,
      );
    } finally {
      activeAssetUploads = Math.max(0, activeAssetUploads - 1);
      emitSnapshot();
    }
  };

  const restorePendingJobs = async (options?: { readonly autoResume?: boolean }): Promise<void> => {
    const restoreEpoch = sessionEpoch;
    const autoResume = options?.autoResume ?? true;
    await ensureOpfsAvailabilityProbed();
    if (restoreEpoch !== sessionEpoch) {
      return;
    }

    const namespace = getNamespace();
    const persistedRecords = await idbStore.listJobsByNamespace(namespace);
    if (restoreEpoch !== sessionEpoch) {
      return;
    }

    const jobsToResume: Array<MutableJobState> = [];
    for (const record of persistedRecords) {
      if (restoreEpoch !== sessionEpoch) {
        return;
      }
      if (
        jobs.has(record.jobId) ||
        record.status === 'completed' ||
        record.status === 'cancelled'
      ) {
        continue;
      }

      const units: Array<MutableUnitState> = [];
      let completedCount = 0;
      let resumableCount = 0;
      let failedCount = 0;

      for (const persistedUnit of record.units) {
        const uploadedSet = new Set(persistedUnit.uploadedFileNames);
        const totalBytes = persistedUnit.files.reduce((sum, file) => sum + file.size, 0);
        const flaggedCount = persistedUnit.files.filter(
          (file) => file.flaggedReason !== undefined,
        ).length;
        const unitSealed =
          persistedUnit.sealed ||
          persistedUnit.status === 'ready' ||
          persistedUnit.status === 'promoted';

        const unit: MutableUnitState = {
          unitClientId: persistedUnit.unitClientId,
          requestId: persistedUnit.requestId,
          stagingUnitId: persistedUnit.stagingUnitId,
          version: persistedUnit.version,
          title: persistedUnit.title,
          contentType: persistedUnit.contentType,
          sortHint: persistedUnit.sortHint,
          suggestedMeta: persistedUnit.suggestedMeta,
          sealed: unitSealed,
          opfsStaged: persistedUnit.opfsStaged,
          files: persistedUnit.files,
          uploadedFileNames: uploadedSet,
          inFlightBytes: new Map(),
          status: persistedUnit.status,
          totalBytes,
          flaggedTailPageCount: flaggedCount,
          chapterId: persistedUnit.chapterId,
          pageCount: persistedUnit.pageCount,
          wordCount: persistedUnit.wordCount,
          published: persistedUnit.published,
          needsReselect: persistedUnit.needsReselect,
          error: persistedUnit.error,
        };

        if (isUnitCompleted(unit, record.autoPromote)) {
          completedCount += 1;
          units.push(unit);
          continue;
        }

        const remainingFiles = unit.files
          .filter((file) => !uploadedSet.has(file.storageName))
          .map((file) => file.storageName);

        // 先前已终态失败的单元保留 failed 状态交由站务按需手动重试，避免刷新后静默重打必败请求。
        if (persistedUnit.status === 'failed') {
          if (!unit.sealed && !unit.needsReselect) {
            const opfsReady =
              unit.opfsStaged &&
              unit.files.length > 0 &&
              // oxlint-disable-next-line eslint/no-await-in-loop -- 逐单元核对 OPFS 断点完整性
              (await opfsStore.hasAllFiles(record.namespace, unit.unitClientId, remainingFiles));
            if (!opfsReady) {
              unit.needsReselect = true;
              unit.error = LOST_OPFS_CACHE_MESSAGE;
            }
          }
          failedCount += 1;
          units.push(unit);
          continue;
        }

        if (unit.sealed && record.autoPromote && unit.stagingUnitId !== null) {
          unit.status = 'ready';
          unit.needsReselect = false;
          unit.error = null;
          resumableCount += 1;
          units.push(unit);
          continue;
        }

        const opfsReady =
          unit.opfsStaged &&
          unit.files.length > 0 &&
          // oxlint-disable-next-line eslint/no-await-in-loop -- 逐单元核对 OPFS 断点完整性
          (await opfsStore.hasAllFiles(record.namespace, unit.unitClientId, remainingFiles));

        if (opfsReady) {
          unit.status = 'queued';
          unit.needsReselect = false;
          unit.error = null;
          resumableCount += 1;
        } else {
          unit.status = 'failed';
          unit.needsReselect = true;
          unit.error = LOST_OPFS_CACHE_MESSAGE;
          failedCount += 1;
        }
        units.push(unit);
      }

      if (restoreEpoch !== sessionEpoch) {
        return;
      }

      // 崩溃发生在全部单元完成之后、删除 IDB 记录之前：直接清理陈旧记录，不误标为 failed。
      if (completedCount === units.length && failedCount === 0 && resumableCount === 0) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按顺序清理已完成残留记录
        await idbStore.deleteJob(record.jobId);
        continue;
      }

      const firstError =
        units.find((unit) => unit.error !== null)?.error ?? LOST_OPFS_CACHE_MESSAGE;
      let restoredStatus: UploadJobStatus;
      if (resumableCount > 0) {
        restoredStatus = autoResume ? 'running' : 'paused';
      } else if (completedCount > 0 && failedCount > 0) {
        restoredStatus = 'partial-failed';
      } else {
        restoredStatus = 'failed';
      }

      const restoredJob: MutableJobState = {
        jobId: record.jobId,
        namespace: record.namespace,
        mode: record.mode,
        batchKey: record.batchKey,
        sourceBundleName: record.sourceBundleName,
        workId: record.workId,
        replaceChapterId: record.replaceChapterId,
        autoPromote: record.autoPromote,
        autoPublish: record.autoPublish,
        publishWork: record.publishWork,
        createdAt: record.createdAt,
        status: restoredStatus,
        restored: resumableCount > 0 && !autoResume,
        error: resumableCount > 0 ? null : firstError,
        fatalAuthError: false,
        activeRunContext: null,
        activeRun: null,
        controlChain: Promise.resolve(),
        units,
      };

      jobs.set(restoredJob.jobId, restoredJob);
      if (resumableCount > 0 && autoResume) {
        jobsToResume.push(restoredJob);
      }
    }

    if (restoreEpoch !== sessionEpoch) {
      return;
    }

    emitSnapshot();
    for (const job of jobsToResume) {
      void runJob(job);
    }
  };

  const resetSession = async (options?: { readonly purgeStorage?: boolean }): Promise<void> => {
    sessionEpoch += 1;
    const namespace = getNamespace();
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

    inspectionSessions.clear();
    jobs.clear();

    if (workerPool !== null) {
      workerPool.dispose();
      workerPool = null;
    }

    if (options?.purgeStorage === true) {
      await Promise.all([
        idbStore.clearNamespace(namespace).catch(() => undefined),
        opfsStore.clearNamespace(namespace).catch(() => undefined),
      ]);
    }

    emitSnapshot();
  };

  const dispose = async (): Promise<void> => {
    await resetSession({ purgeStorage: false });
    listeners.clear();
    await idbStore.close();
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
    uploadAsset,
    appendStagingPages,
    subscribe,
    getSnapshot,
    restorePendingJobs,
    resetSession,
    dispose,
  };
};
