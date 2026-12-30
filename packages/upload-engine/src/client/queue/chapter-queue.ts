import PQueue from 'p-queue';
import { uuidv7 } from 'uuidv7';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { ContentType } from '@moelian/contracts/common';

import { createAbortError } from '../shared/abort.ts';
import type {
  ChapterUploadPlan,
  JobCompletedEvent,
  LazyChapterContentReader,
  UploadEngineSnapshot,
  UploadJobControlAction,
  UploadJobStatus,
} from '../types.ts';
import { buildEngineSnapshot, buildJobCompletedEvent, isUnitCompleted } from './engine-state.ts';
import type {
  JobControlIntent,
  MutableJobState,
  MutableUnitState,
  RunAbortContext,
} from './engine-state.ts';
import { runChapterUploadUnit } from './unit-upload.ts';
import type { UnitUploadDeps } from './unit-upload.ts';

// 经函数读取并发变更的意图，避免 TS 跨 await 将其误收窄为初始 null。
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

export interface ChapterQueueDeps extends Omit<UnitUploadDeps, 'emitState'> {
  formatError: (error: unknown) => string;
  isFatalAuthError?: (error: unknown) => boolean;
  onJobCompleted?: (event: JobCompletedEvent) => void;
}

export interface ChapterUploadQueue {
  enqueueChapters: (plan: ChapterUploadPlan) => Promise<string>;
  control: (jobId: string, action: UploadJobControlAction) => Promise<void>;
  trackActiveUpload: <T>(work: () => Promise<T>) => Promise<T>;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => UploadEngineSnapshot;
  reset: () => Promise<void>;
  clearListeners: () => void;
}

export const createChapterUploadQueue = (deps: ChapterQueueDeps): ChapterUploadQueue => {
  const jobs = new Map<string, MutableJobState>();
  const listeners = new Set<() => void>();
  let activeStandaloneUploads = 0;
  let cachedSnapshot: UploadEngineSnapshot = buildEngineSnapshot(
    jobs.values(),
    activeStandaloneUploads,
  );

  const emitSnapshot = (): void => {
    cachedSnapshot = buildEngineSnapshot(jobs.values(), activeStandaloneUploads);
    for (const listener of listeners) {
      listener();
    }
  };

  const emitJobCompleted = (job: MutableJobState, status: JobCompletedEvent['status']): void => {
    deps.onJobCompleted?.(buildJobCompletedEvent(job, status));
  };

  const unitUploadDeps: UnitUploadDeps = {
    ...deps,
    emitState: emitSnapshot,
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
            await runChapterUploadUnit(unitUploadDeps, job, unit, runContext.controller.signal);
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
            unit.error = deps.formatError(error);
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

    const jobId = uuidv7();
    const job: MutableJobState = {
      jobId,
      sourceBundleName: plan.sourceBundleName ?? null,
      workId: plan.workId,
      replaceChapterId: plan.replaceChapterId ?? null,
      autoPublish: plan.autoPublish ?? false,
      publishWork: plan.publishWork ?? false,
      createdAt: Date.now(),
      status: 'queued',
      error: null,
      fatalAuthError: false,
      activeRunContext: null,
      activeRun: null,
      controlChain: Promise.resolve(),
      units: plan.chapters.map((chapter) => createInitialUnitState(chapter)),
    };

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

  const trackActiveUpload = async <T>(work: () => Promise<T>): Promise<T> => {
    activeStandaloneUploads += 1;
    emitSnapshot();
    try {
      return await work();
    } finally {
      activeStandaloneUploads = Math.max(0, activeStandaloneUploads - 1);
      emitSnapshot();
    }
  };

  const reset = async (): Promise<void> => {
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
    emitSnapshot();
  };

  return {
    enqueueChapters,
    control,
    trackActiveUpload,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => cachedSnapshot,
    reset,
    clearListeners: () => {
      listeners.clear();
    },
  };
};
