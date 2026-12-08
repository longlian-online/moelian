import type { StagingFileEntry } from '@moelian/contracts/common';

import type { PersistedUploadJobRecord, PersistedUploadUnitRecord } from './idb-store.ts';
import type {
  JobCompletedEvent,
  UploadCapsuleMode,
  UploadCapsulePhase,
  UploadCapsuleSnapshot,
  UploadEngineSnapshot,
  UploadJobCoreFields,
  UploadJobSnapshot,
  UploadJobStatus,
  UploadUnitCoreFields,
  UploadUnitSnapshot,
  UploadUnitStatus,
} from './types.ts';
import type { LazyChapterContentReader } from './vfs.ts';
import { computeInFlightPercent } from './xhr-put.ts';

export const MAX_PERCENT = 100;

export type JobControlIntent = 'pause' | 'cancel' | 'reset' | null;

export interface RunAbortContext {
  intent: JobControlIntent;
  readonly controller: AbortController;
}

export interface MutableUnitState {
  readonly unitClientId: string;
  readonly requestId: string;
  stagingUnitId: string | null;
  version: number | null;
  readonly title: string;
  readonly contentType: UploadUnitCoreFields['contentType'];
  readonly sortHint: number;
  readonly suggestedMeta?: UploadUnitCoreFields['suggestedMeta'];
  sealed: boolean;
  opfsStaged: boolean;
  files: ReadonlyArray<StagingFileEntry>;
  readonly uploadedFileNames: Set<string>;
  readonly inFlightBytes: Map<string, number>;
  status: UploadUnitStatus;
  totalBytes: number;
  flaggedTailPageCount: number;
  chapterId: number | null;
  pageCount: number | null;
  wordCount: number | null;
  published: boolean;
  needsReselect: boolean;
  error: string | null;
  sourceReader?: LazyChapterContentReader;
}

export interface MutableJobState {
  readonly jobId: string;
  readonly namespace: string;
  readonly mode: UploadJobCoreFields['mode'];
  readonly batchKey: string | null;
  readonly sourceBundleName: string | null;
  readonly workId: number | null;
  readonly replaceChapterId: number | null;
  readonly autoPromote: boolean;
  readonly autoPublish: boolean;
  readonly publishWork: boolean;
  readonly createdAt: number;
  status: UploadJobStatus;
  restored: boolean;
  error: string | null;
  fatalAuthError: boolean;
  activeRunContext: RunAbortContext | null;
  activeRun: Promise<void> | null;
  controlChain: Promise<void>;
  readonly units: Array<MutableUnitState>;
}

export const toBlobFromBytes = (bytes: Uint8Array, mimeType: string): Blob => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: mimeType });
};

export const isUnitCompleted = (
  unit: Pick<MutableUnitState, 'status'>,
  autoPromote: boolean,
): boolean =>
  autoPromote ? unit.status === 'promoted' : unit.status === 'ready' || unit.status === 'promoted';

const computeUnitBytes = (
  unit: MutableUnitState,
  autoPromote: boolean,
): {
  readonly totalBytes: number;
  readonly uploadedBytes: number;
  readonly progressPercent: number;
} => {
  const totalBytes = unit.totalBytes;
  if (isUnitCompleted(unit, autoPromote)) {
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

const buildUnitSnapshot = (unit: MutableUnitState, autoPromote: boolean): UploadUnitSnapshot => {
  const { totalBytes, uploadedBytes, progressPercent } = computeUnitBytes(unit, autoPromote);
  return {
    unitClientId: unit.unitClientId,
    requestId: unit.requestId,
    stagingUnitId: unit.stagingUnitId,
    version: unit.version,
    title: unit.title,
    contentType: unit.contentType,
    sortHint: unit.sortHint,
    suggestedMeta: unit.suggestedMeta,
    status: unit.status,
    progressPercent,
    totalBytes,
    uploadedBytes,
    totalFiles: unit.files.length,
    uploadedFiles: unit.uploadedFileNames.size,
    flaggedTailPageCount: unit.flaggedTailPageCount,
    chapterId: unit.chapterId,
    pageCount: unit.pageCount,
    wordCount: unit.wordCount,
    published: unit.published,
    needsReselect: unit.needsReselect,
    error: unit.error,
    capabilities: {
      canRetry: unit.status === 'failed' && !unit.needsReselect,
      canCancel:
        unit.status === 'queued' ||
        unit.status === 'preparing' ||
        unit.status === 'uploading' ||
        unit.status === 'sealing',
    },
  };
};

const buildJobSnapshot = (job: MutableJobState): UploadJobSnapshot => {
  const units = job.units.map((unit) => buildUnitSnapshot(unit, job.autoPromote));
  let totalBytes = 0;
  let uploadedBytes = 0;
  let completedUnits = 0;
  let failedUnits = 0;
  let hasRetryableFailedUnit = false;

  for (let index = 0; index < job.units.length; index += 1) {
    const unit = job.units[index];
    const snap = units[index];
    if (!unit || !snap) {
      continue;
    }
    totalBytes += snap.totalBytes;
    uploadedBytes += snap.uploadedBytes;
    if (isUnitCompleted(unit, job.autoPromote)) {
      completedUnits += 1;
    } else if (unit.status === 'failed') {
      failedUnits += 1;
      if (!unit.needsReselect) {
        hasRetryableFailedUnit = true;
      }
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
    mode: job.mode,
    batchKey: job.batchKey,
    sourceBundleName: job.sourceBundleName,
    workId: job.workId,
    replaceChapterId: job.replaceChapterId,
    autoPromote: job.autoPromote,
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
    restored: job.restored,
    error: job.error,
    units,
    capabilities: {
      canPause: isActive,
      canResume: isPaused,
      canRetry: isFailed && hasRetryableFailedUnit,
      canCancel: isActive || isPaused,
      canDismiss: isTerminal,
    },
  };
};

const buildCapsuleSnapshot = (
  jobs: ReadonlyArray<UploadJobSnapshot>,
  activeJobs: ReadonlyArray<UploadJobSnapshot>,
  completedJobs: ReadonlyArray<UploadJobSnapshot>,
  failedJobs: ReadonlyArray<UploadJobSnapshot>,
  restoredPendingCount: number,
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
  } else if (
    failedJobs.length > 0 ||
    restoredPendingCount > 0 ||
    pausedJobs.length > 0 ||
    completedJobs.length > 0
  ) {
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
    restoredPendingCount,
    completedJobCount: completedJobs.length,
    totalJobCount: jobs.length,
  };
};

export const buildEngineSnapshot = (
  jobs: Iterable<MutableJobState>,
  activeAssetUploads: number,
  opfsAvailable: boolean,
): UploadEngineSnapshot => {
  const jobSnapshots = Array.from(jobs, buildJobSnapshot);
  const activeJobs = jobSnapshots.filter(
    (job) => job.status === 'queued' || job.status === 'running',
  );
  const completedJobs = jobSnapshots.filter((job) => job.status === 'completed');
  const failedJobs = jobSnapshots.filter(
    (job) => job.status === 'failed' || job.status === 'partial-failed',
  );
  const restoredPendingCount = jobSnapshots.filter(
    (job) => job.restored && job.status === 'paused',
  ).length;
  const hasActiveUploads =
    jobSnapshots.some(
      (job) => job.status === 'queued' || job.status === 'running' || job.status === 'paused',
    ) || activeAssetUploads > 0;

  return {
    capsule: buildCapsuleSnapshot(
      jobSnapshots,
      activeJobs,
      completedJobs,
      failedJobs,
      restoredPendingCount,
    ),
    jobs: jobSnapshots,
    activeJobs,
    completedJobs,
    failedJobs,
    hasActiveUploads,
    opfsAvailable,
    restoredPendingCount,
  };
};

export const toPersistedJobRecord = (job: MutableJobState): PersistedUploadJobRecord => ({
  jobId: job.jobId,
  namespace: job.namespace,
  mode: job.mode,
  batchKey: job.batchKey,
  sourceBundleName: job.sourceBundleName,
  workId: job.workId,
  replaceChapterId: job.replaceChapterId,
  autoPromote: job.autoPromote,
  autoPublish: job.autoPublish,
  publishWork: job.publishWork,
  createdAt: job.createdAt,
  status: job.status,
  error: job.error,
  units: job.units.map((unit): PersistedUploadUnitRecord => ({
    unitClientId: unit.unitClientId,
    requestId: unit.requestId,
    stagingUnitId: unit.stagingUnitId,
    version: unit.version,
    title: unit.title,
    contentType: unit.contentType,
    sortHint: unit.sortHint,
    suggestedMeta: unit.suggestedMeta,
    sealed: unit.sealed,
    opfsStaged: unit.opfsStaged,
    files: unit.files,
    uploadedFileNames: [...unit.uploadedFileNames],
    status: unit.status,
    chapterId: unit.chapterId,
    pageCount: unit.pageCount,
    wordCount: unit.wordCount,
    published: unit.published,
    needsReselect: unit.needsReselect,
    error: unit.error,
  })),
});

export const buildJobCompletedEvent = (
  job: MutableJobState,
  status: JobCompletedEvent['status'],
): JobCompletedEvent => {
  const completedUnits = job.units.filter((unit) => isUnitCompleted(unit, job.autoPromote)).length;
  const failedUnits = job.units.filter((unit) => unit.status === 'failed').length;
  const promotedCount = job.units.filter((unit) => unit.status === 'promoted').length;
  const publishedCount = job.units.filter((unit) => unit.published).length;

  return {
    jobId: job.jobId,
    mode: job.mode,
    status,
    workId: job.workId,
    replaceChapterId: job.replaceChapterId,
    autoPromote: job.autoPromote,
    autoPublish: job.autoPublish,
    completedUnits,
    failedUnits,
    totalUnits: job.units.length,
    promotedCount,
    publishedCount,
    fatalAuthError: status === 'cancelled' ? false : job.fatalAuthError,
    error: status === 'cancelled' ? null : job.error,
  };
};
