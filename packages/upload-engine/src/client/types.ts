import type {
  AdminResourceUploadType,
  AdminSingleAssetProfileKey,
  ContentType,
  MangaAllowedExt,
  SingleAssetAllowedExt,
} from '@moelian/contracts/common';

import type { PixelCropArea, RightAngleRotation } from '../core/image-compression.ts';
import type { UploadTransport } from './transport.ts';
import type { ProcessorWorkerApi } from './worker-types.ts';

export type { PixelCropArea, RightAngleRotation } from '../core/image-compression.ts';

export interface LazyFileReader {
  name: string;
  relativePath: string;
  size: number;
  readBytes: (signal?: AbortSignal) => Promise<Uint8Array>;
  readBlob: (signal?: AbortSignal) => Promise<Blob>;
}

export interface ChapterContentSession {
  entries: Array<LazyFileReader>;
  close: () => Promise<void>;
}

export interface LazyChapterContentReader {
  open: (signal?: AbortSignal) => Promise<ChapterContentSession>;
}

export interface ChapterUploadPlanItem {
  title: string;
  contentType: ContentType;
  sortHint: number;
  totalBytes: number;
  sourceReader: LazyChapterContentReader;
}

export interface ChapterUploadPlan {
  workId: number;
  replaceChapterId?: number;
  sourceBundleName?: string;
  autoPublish?: boolean;
  publishWork?: boolean;
  chapters: Array<ChapterUploadPlanItem>;
}

export type UploadJobControlAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'dismiss';

export type UploadJobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'partial-failed'
  | 'failed'
  | 'cancelled';

export type UploadUnitStatus =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'committing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UploadUnitCapabilities {
  readonly canRetry: boolean;
  readonly canCancel: boolean;
}

export interface UploadUnitCoreFields {
  readonly unitClientId: string;
  readonly resourceId: number | null;
  readonly originalProductId: number | null;
  readonly title: string;
  readonly contentType: ContentType;
  readonly sortHint: number;
  readonly status: UploadUnitStatus;
  readonly chapterId: number | null;
  readonly pageCount: number | null;
  readonly wordCount: number | null;
  readonly published: boolean;
  readonly error: string | null;
}

export interface UploadUnitSnapshot extends UploadUnitCoreFields {
  readonly progressPercent: number;
  readonly totalBytes: number;
  readonly uploadedBytes: number;
  readonly totalFiles: number;
  readonly uploadedFiles: number;
  readonly capabilities: UploadUnitCapabilities;
}

export interface UploadJobCapabilities {
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canRetry: boolean;
  readonly canCancel: boolean;
  readonly canDismiss: boolean;
}

interface UploadJobCoreFields {
  readonly jobId: string;
  readonly sourceBundleName: string | null;
  readonly workId: number;
  readonly replaceChapterId: number | null;
  readonly autoPublish: boolean;
  readonly publishWork: boolean;
  readonly createdAt: number;
  readonly status: UploadJobStatus;
  readonly error: string | null;
}

export interface UploadJobSnapshot extends UploadJobCoreFields {
  readonly progressPercent: number;
  readonly totalBytes: number;
  readonly uploadedBytes: number;
  readonly completedUnits: number;
  readonly failedUnits: number;
  readonly totalUnits: number;
  readonly units: ReadonlyArray<UploadUnitSnapshot>;
  readonly capabilities: UploadJobCapabilities;
}

export type UploadCapsuleMode = 'idle' | 'active' | 'attention';
export type UploadCapsulePhase = 'processing' | 'uploading' | null;

export interface UploadCapsuleSnapshot {
  readonly mode: UploadCapsuleMode;
  readonly focusJobId: string | null;
  readonly activePhase: UploadCapsulePhase;
  readonly progressPercent: number;
  readonly completedUnits: number;
  readonly totalUnits: number;
  readonly queuedCount: number;
  readonly failedJobCount: number;
  readonly completedJobCount: number;
  readonly totalJobCount: number;
}

export interface UploadEngineSnapshot {
  readonly capsule: UploadCapsuleSnapshot;
  readonly jobs: ReadonlyArray<UploadJobSnapshot>;
  readonly activeJobs: ReadonlyArray<UploadJobSnapshot>;
  readonly completedJobs: ReadonlyArray<UploadJobSnapshot>;
  readonly failedJobs: ReadonlyArray<UploadJobSnapshot>;
  readonly hasActiveUploads: boolean;
}

export interface AssetUploadProgressDetail {
  percent: number;
  loaded: number;
  total: number;
  bytesPerSecond: number;
}

export interface PrepareAssetOptions {
  profile: AdminSingleAssetProfileKey;
  crop?: PixelCropArea;
  rotation?: RightAngleRotation;
  outputFileName?: string;
  signal?: AbortSignal;
}

export interface PrepareAssetResult {
  file: File;
  width: number;
  height: number;
  ext: SingleAssetAllowedExt;
  mimeType: string;
  size: number;
}

export interface UploadAssetOptions {
  kind: AdminResourceUploadType;
  profile: AdminSingleAssetProfileKey;
  onProgress?: (pct: number, detail: AssetUploadProgressDetail) => void;
  signal?: AbortSignal;
}

export interface UploadAssetResult {
  resourceId: number;
  url: string;
}

export interface ProcessedMangaImage {
  originalName: string;
  blob: Blob;
  ext: MangaAllowedExt;
  mimeType: string;
  size: number;
  width: number;
  height: number;
}

export interface ProcessMangaImagesProgress {
  completedFiles: number;
  totalFiles: number;
}

export interface ProcessMangaImagesOptions {
  onProgress?: (progress: ProcessMangaImagesProgress) => void;
  signal?: AbortSignal;
}

export interface PresignedUploadObject {
  url: string;
  blob: Blob;
  contentType: string;
}

export interface UploadPresignedObjectsOptions {
  concurrency?: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface UnitCompletedEvent {
  jobId: string;
  unitClientId: string;
  resourceId: number;
  workId: number;
  chapterId: number;
  title: string;
  contentType: ContentType;
  pageCount: number | null;
  wordCount: number | null;
  published: boolean;
  workPublished: boolean;
}

export interface JobCompletedEvent {
  jobId: string;
  status: Extract<UploadJobStatus, 'completed' | 'partial-failed' | 'failed' | 'cancelled'>;
  workId: number;
  replaceChapterId: number | null;
  autoPublish: boolean;
  completedUnits: number;
  failedUnits: number;
  totalUnits: number;
  publishedCount: number;
  fatalAuthError: boolean;
  error: string | null;
}

export interface UploadEngineDeps {
  transport: UploadTransport;
  isFatalAuthError?: (error: unknown) => boolean;
  formatErrorMessage?: (error: unknown) => string;
  onUnitCompleted?: (event: UnitCompletedEvent) => void;
  onJobCompleted?: (event: JobCompletedEvent) => void;
  workerConcurrency?: number;
  retryMinTimeoutMs?: number;
  signatureRefreshIntervalMs?: number;
  now?: () => number;
  processorOverride?: ProcessorWorkerApi;
  createWorker?: () => Worker;
}

export interface UploadEngine {
  enqueueChapters: (plan: ChapterUploadPlan) => Promise<string>;
  control: (jobId: string, action: UploadJobControlAction) => Promise<void>;
  prepareAsset: (file: File, options: PrepareAssetOptions) => Promise<PrepareAssetResult>;
  uploadAsset: (file: File, options: UploadAssetOptions) => Promise<UploadAssetResult>;
  processMangaImages: (
    files: Array<File>,
    options?: ProcessMangaImagesOptions,
  ) => Promise<Array<ProcessedMangaImage>>;
  uploadPresignedObjects: (
    items: Array<PresignedUploadObject>,
    options?: UploadPresignedObjectsOptions,
  ) => Promise<void>;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => UploadEngineSnapshot;
  resetSession: () => Promise<void>;
  dispose: () => Promise<void>;
}
