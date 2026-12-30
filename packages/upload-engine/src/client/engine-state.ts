/**
 * 上传引擎内部可变状态模型与不可变外部快照投影模块。
 * 负责将任务与章节单元的运行态实时汇总为任务列表、全局胶囊状态与终态完成事件。
 */

import type { ChapterUploadFile } from '@moelian/contracts/common';

import { computeInFlightPercent } from '../core/upload-utils.ts';
import type {
  JobCompletedEvent,
  LazyChapterContentReader,
  UploadCapsuleMode,
  UploadCapsulePhase,
  UploadCapsuleSnapshot,
  UploadEngineSnapshot,
  UploadJobSnapshot,
  UploadJobStatus,
  UploadUnitCoreFields,
  UploadUnitSnapshot,
  UploadUnitStatus,
} from './types.ts';

export const MAX_PERCENT = 100;

export type JobControlIntent = 'pause' | 'cancel' | 'reset' | null;

export interface RunAbortContext {
  intent: JobControlIntent;
  readonly controller: AbortController;
}

export interface MutableUnitState {
  readonly unitClientId: string;
  resourceId: number | null;
  originalProductId: number | null;
  readonly title: string;
  readonly contentType: UploadUnitCoreFields['contentType'];
  readonly sortHint: number;
  files: Array<ChapterUploadFile>;
  readonly blobs: Map<string, Blob>;
  readonly uploadedFileNames: Set<string>;
  readonly inFlightBytes: Map<string, number>;
  status: UploadUnitStatus;
  totalBytes: number;
  chapterId: number | null;
  pageCount: number | null;
  wordCount: number | null;
  published: boolean;
  error: string | null;
  sourceReader?: LazyChapterContentReader;
}

export interface MutableJobState {
  readonly jobId: string;
  readonly sourceBundleName: string | null;
  readonly workId: number;
  readonly replaceChapterId: number | null;
  readonly autoPublish: boolean;
  readonly publishWork: boolean;
  readonly createdAt: number;
  status: UploadJobStatus;
  error: string | null;
  fatalAuthError: boolean;
  activeRunContext: RunAbortContext | null;
  activeRun: Promise<void> | null;
  controlChain: Promise<void>;
  readonly units: Array<MutableUnitState>;
}

/** 将 Uint8Array 复制并封装为独立 Blob，避免底层共享缓冲被 Transferable 转移后失效。 */
export const toBlobFromBytes = (bytes: Uint8Array, mimeType: string): Blob => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: mimeType });
};

/** 判断单个章节上传单元是否已进入完成终态。 */
export const isUnitCompleted = (unit: Pick<MutableUnitState, 'status'>): boolean =>
  unit.status === 'completed';

/** 汇总单个章节单元的总字节、已传字节（已完成文件 + 在途字节）及进度百分比。 */
const computeUnitBytes = (
  unit: MutableUnitState,
): {
  totalBytes: number;
  uploadedBytes: number;
  progressPercent: number;
} => {
  const totalBytes = unit.totalBytes;
  if (isUnitCompleted(unit)) {
    return {
      totalBytes,
      uploadedBytes: totalBytes,
      progressPercent: MAX_PERCENT,
    };
  }
  let uploadedBytes = 0;
  for (const file of unit.files) {
    if (unit.uploadedFileNames.has(file.storageName)) {
      uploadedBytes += file.size;
    } else {
      uploadedBytes += unit.inFlightBytes.get(file.storageName) ?? 0;
    }
  }
  const progressPercent = computeInFlightPercent(uploadedBytes, totalBytes);
  return { totalBytes, uploadedBytes, progressPercent };
};

/** 将单个可变章节单元状态投影为不可变快照并派生可重试/可取消操作能力位。 */
const buildUnitSnapshot = (unit: MutableUnitState): UploadUnitSnapshot => {
  const { totalBytes, uploadedBytes, progressPercent } = computeUnitBytes(unit);
  return {
    unitClientId: unit.unitClientId,
    resourceId: unit.resourceId,
    originalProductId: unit.originalProductId,
    title: unit.title,
    contentType: unit.contentType,
    sortHint: unit.sortHint,
    status: unit.status,
    progressPercent,
    totalBytes,
    uploadedBytes,
    totalFiles: unit.files.length,
    uploadedFiles: unit.uploadedFileNames.size,
    chapterId: unit.chapterId,
    pageCount: unit.pageCount,
    wordCount: unit.wordCount,
    published: unit.published,
    error: unit.error,
    capabilities: {
      canRetry: unit.status === 'failed',
      canCancel:
        unit.status === 'queued' ||
        unit.status === 'preparing' ||
        unit.status === 'uploading' ||
        unit.status === 'committing',
    },
  };
};

/** 聚合任务下全部章节单元的字节、计数与状态，投影为任务快照与操作能力位。 */
const buildJobSnapshot = (job: MutableJobState): UploadJobSnapshot => {
  const units = job.units.map(buildUnitSnapshot);
  let totalBytes = 0;
  let uploadedBytes = 0;
  let completedUnits = 0;
  let failedUnits = 0;

  for (let index = 0; index < job.units.length; index += 1) {
    const unit = job.units[index];
    const snap = units[index];
    if (!unit || !snap) {
      continue;
    }
    totalBytes += snap.totalBytes;
    uploadedBytes += snap.uploadedBytes;
    if (isUnitCompleted(unit)) {
      completedUnits += 1;
    } else if (unit.status === 'failed') {
      failedUnits += 1;
    }
  }

  let progressPercent = 0;
  if (job.status === 'completed' || (units.length > 0 && completedUnits === units.length)) {
    progressPercent = MAX_PERCENT;
  } else if (totalBytes > 0) {
    progressPercent = computeInFlightPercent(uploadedBytes, totalBytes);
  } else if (units.length > 0) {
    progressPercent = computeInFlightPercent(completedUnits, units.length);
  }

  const isActive = job.status === 'queued' || job.status === 'running';
  const isPaused = job.status === 'paused';
  const isFailed = job.status === 'failed' || job.status === 'partial-failed';
  const isTerminal = job.status === 'completed' || job.status === 'cancelled' || isFailed;

  return {
    jobId: job.jobId,
    sourceBundleName: job.sourceBundleName,
    workId: job.workId,
    replaceChapterId: job.replaceChapterId,
    autoPublish: job.autoPublish,
    publishWork: job.publishWork,
    status: job.status,
    createdAt: job.createdAt,
    progressPercent,
    totalBytes,
    uploadedBytes,
    completedUnits,
    failedUnits,
    totalUnits: units.length,
    error: job.error,
    units,
    capabilities: {
      canPause: isActive,
      canResume: isPaused,
      canRetry: isFailed && failedUnits > 0,
      canCancel: isActive || isPaused,
      canDismiss: isTerminal,
    },
  };
};

/** 根据活跃、失败、暂停与已完成任务集合派生顶部全局上传胶囊的展示模式、阶段与主进度。 */
const buildCapsuleSnapshot = (
  jobs: Array<UploadJobSnapshot>,
  activeJobs: Array<UploadJobSnapshot>,
  completedJobs: Array<UploadJobSnapshot>,
  failedJobs: Array<UploadJobSnapshot>,
): UploadCapsuleSnapshot => {
  const pausedJobs = jobs.filter((job) => job.status === 'paused');

  let mode: UploadCapsuleMode = 'idle';
  let focusJobId: string | null = null;
  let activePhase: UploadCapsulePhase = null;
  let progressPercent = 0;
  let completedUnits = 0;
  let totalUnits = 0;

  if (activeJobs.length > 0) {
    mode = 'active';
    focusJobId = activeJobs[0]?.jobId ?? null;
    let totalBytes = 0;
    let uploadedBytes = 0;
    let anyPreparing = false;
    for (const job of activeJobs) {
      totalBytes += job.totalBytes;
      uploadedBytes += job.uploadedBytes;
      completedUnits += job.completedUnits;
      totalUnits += job.totalUnits;
      if (job.units.some((unit) => unit.status === 'preparing')) {
        anyPreparing = true;
      }
    }
    activePhase = anyPreparing ? 'processing' : 'uploading';
    progressPercent =
      totalBytes > 0
        ? computeInFlightPercent(uploadedBytes, totalBytes)
        : computeInFlightPercent(completedUnits, totalUnits);
  } else if (failedJobs.length > 0 || pausedJobs.length > 0 || completedJobs.length > 0) {
    mode = 'attention';
    focusJobId = failedJobs[0]?.jobId ?? pausedJobs[0]?.jobId ?? completedJobs[0]?.jobId ?? null;
    for (const job of jobs) {
      completedUnits += job.completedUnits;
      totalUnits += job.totalUnits;
    }
    progressPercent =
      completedJobs.length > 0 && failedJobs.length === 0 && pausedJobs.length === 0
        ? MAX_PERCENT
        : computeInFlightPercent(completedUnits, totalUnits);
  }

  return {
    mode,
    focusJobId,
    activePhase,
    progressPercent,
    completedUnits,
    totalUnits,
    queuedCount: Math.max(0, activeJobs.length - 1),
    failedJobCount: failedJobs.length,
    completedJobCount: completedJobs.length,
    totalJobCount: jobs.length,
  };
};

/**
 * 从当前全部任务与在途单资源上传计数生成完整不可变引擎快照。
 * 每次状态变更时生成新引用以驱动订阅方（如 useSyncExternalStore）精确重渲染。
 */
export const buildEngineSnapshot = (
  jobs: Iterable<MutableJobState>,
  activeAssetUploads: number,
): UploadEngineSnapshot => {
  const jobSnapshots = Array.from(jobs, buildJobSnapshot);
  const activeJobs = jobSnapshots.filter(
    (job) => job.status === 'queued' || job.status === 'running',
  );
  const completedJobs = jobSnapshots.filter((job) => job.status === 'completed');
  const failedJobs = jobSnapshots.filter(
    (job) => job.status === 'failed' || job.status === 'partial-failed',
  );
  const hasActiveUploads =
    jobSnapshots.some(
      (job) => job.status === 'queued' || job.status === 'running' || job.status === 'paused',
    ) || activeAssetUploads > 0;

  return {
    capsule: buildCapsuleSnapshot(jobSnapshots, activeJobs, completedJobs, failedJobs),
    jobs: jobSnapshots,
    activeJobs,
    completedJobs,
    failedJobs,
    hasActiveUploads,
  };
};

/** 按任务当前单元统计构造任务结束回调载荷（取消态清零错误与鉴权异常标记）。 */
export const buildJobCompletedEvent = (
  job: MutableJobState,
  status: JobCompletedEvent['status'],
): JobCompletedEvent => {
  const completedUnits = job.units.filter(isUnitCompleted).length;
  const failedUnits = job.units.filter((unit) => unit.status === 'failed').length;
  const publishedCount = job.units.filter((unit) => unit.published).length;

  return {
    jobId: job.jobId,
    status,
    workId: job.workId,
    replaceChapterId: job.replaceChapterId,
    autoPublish: job.autoPublish,
    completedUnits,
    failedUnits,
    totalUnits: job.units.length,
    publishedCount,
    fatalAuthError: status === 'cancelled' ? false : job.fatalAuthError,
    error: status === 'cancelled' ? null : job.error,
  };
};
