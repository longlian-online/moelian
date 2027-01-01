import type { UploadEngineSnapshot } from '@moelian/upload-engine/client';
import { computeInFlightPercent, MAX_PERCENT } from '@moelian/upload-engine/core';

type UploadCapsuleMode = 'idle' | 'active' | 'attention';
type UploadCapsulePhase = 'processing' | 'uploading' | null;

export interface UploadCapsuleSnapshot {
  mode: UploadCapsuleMode;
  activePhase: UploadCapsulePhase;
  progressPercent: number;
  completedUnits: number;
  queuedCount: number;
  pausedJobCount: number;
  failedJobCount: number;
}

export const deriveUploadCapsuleSnapshot = (
  snapshot: UploadEngineSnapshot,
): UploadCapsuleSnapshot => {
  const { jobs, activeJobs, completedJobs, failedJobs } = snapshot;
  const pausedJobs = jobs.filter((job) => job.status === 'paused' && job.capabilities.canResume);

  let mode: UploadCapsuleMode = 'idle';
  let activePhase: UploadCapsulePhase = null;
  let progressPercent = 0;
  let completedUnits = 0;

  if (activeJobs.length > 0) {
    mode = 'active';
    let totalBytes = 0;
    let uploadedBytes = 0;
    let totalUnits = 0;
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
    let totalUnits = 0;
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
    activePhase,
    progressPercent,
    completedUnits,
    queuedCount: Math.max(0, activeJobs.length - 1),
    pausedJobCount: pausedJobs.length,
    failedJobCount: failedJobs.length,
  };
};
