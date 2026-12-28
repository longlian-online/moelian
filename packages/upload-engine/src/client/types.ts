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

export { ADMIN_ASSET_ACCEPT } from '../core/mime.ts';
export { DEFAULT_TXT_SPLIT_REGEX_SOURCE } from './txt-split.ts';

export interface DragEventInput {
  type: string;
  dataTransfer: {
    items: ArrayLike<{
      kind: string;
      getAsFile: () => File | null;
      webkitGetAsEntry?: () => unknown;
    }> | null;
    files?: ArrayLike<File> | null;
  } | null;
}

export type UploadInputSource = DragEvent | DragEventInput | FileList | Array<File>;

export interface InspectionContext {
  mode: 'work';
  workId: number;
  contentType: ContentType;
  replaceChapterId?: number;
  replaceChapterTitle?: string;
}

export const toInspectionContext = (
  context: Pick<InspectionContext, 'workId' | 'contentType'> & {
    replaceChapter?: { id: number; title: string };
  },
): InspectionContext => ({
  mode: 'work',
  workId: context.workId,
  contentType: context.contentType,
  replaceChapterId: context.replaceChapter?.id,
  replaceChapterTitle: context.replaceChapter?.title,
});

export type InputParadigm = 'B_MANGA_MULTI' | 'C_MANGA_SINGLE' | 'D_NOVEL';

export const INSPECTION_ERROR_CODES = {
  EMPTY_INPUT: 'EMPTY_INPUT',
  UNSUPPORTED_ARCHIVE_FORMAT: 'UNSUPPORTED_ARCHIVE_FORMAT',
  ENCRYPTED_OR_SPLIT_ARCHIVE: 'ENCRYPTED_OR_SPLIT_ARCHIVE',
  ZIP_NESTING_TOO_DEEP: 'ZIP_NESTING_TOO_DEEP',
  ZIP_BOMB_DETECTED: 'ZIP_BOMB_DETECTED',
  INPUT_FILE_TOO_LARGE: 'INPUT_FILE_TOO_LARGE',
  MIXED_DIRECTORY_STRUCTURE: 'MIXED_DIRECTORY_STRUCTURE',
  REPLACE_REQUIRES_SINGLE_CHAPTER: 'REPLACE_REQUIRES_SINGLE_CHAPTER',
  TOO_MANY_CHAPTERS: 'TOO_MANY_CHAPTERS',
  TOO_MANY_FILES_IN_CHAPTER: 'TOO_MANY_FILES_IN_CHAPTER',
  UNSUPPORTED_FILE_FORMAT: 'UNSUPPORTED_FILE_FORMAT',
  EMPTY_CHAPTER: 'EMPTY_CHAPTER',
  INVALID_PATH: 'INVALID_PATH',
  INVALID_ARCHIVE: 'INVALID_ARCHIVE',
  INVALID_PARADIGM_INPUT: 'INVALID_PARADIGM_INPUT',
} as const;

export type InspectionErrorCode =
  (typeof INSPECTION_ERROR_CODES)[keyof typeof INSPECTION_ERROR_CODES];

export const INSPECTION_WARNING_CODES = {
  ZERO_BYTE_FILE_SKIPPED: 'ZERO_BYTE_FILE_SKIPPED',
  DUAL_FORMAT_CONFLICT: 'DUAL_FORMAT_CONFLICT',
} as const;

export type InspectionWarningCode =
  (typeof INSPECTION_WARNING_CODES)[keyof typeof INSPECTION_WARNING_CODES];

export type InspectionIssueCode = InspectionErrorCode | InspectionWarningCode;

export interface InspectionIssue<TCode extends string = InspectionIssueCode> {
  code: TCode;
  message: string;
  path?: string;
}

export type ConflictFormatChoice = 'docx' | 'txt';

export interface DualFormatConflict {
  conflictId: string;
  itemId: string;
  stem: string;
  title: string;
  txtFileName: string;
  txtSize: number;
  docxFileName: string;
  docxSize: number;
}

export interface TxtSplitChapterPreview {
  index: number;
  title: string;
  charCount: number;
  previewText: string;
}

export interface TxtSplitPreview {
  sourceFileName: string;
  detectedEncoding: string;
  pattern: string;
  isValidPattern: boolean;
  patternError?: string;
  chapters: Array<TxtSplitChapterPreview>;
}

export interface InspectionItem {
  itemId: string;
  title: string;
  rawSourceName: string;
  contentType: ContentType;
  fileCount: number;
  totalBytes: number;
  sortHint: number;
  conflictId?: string;
  selectedByDefault: boolean;
}

export interface InspectionResult {
  inspectionId: string;
  context: InspectionContext;
  paradigm: InputParadigm | null;
  sourceBundleName?: string;
  items: Array<InspectionItem>;
  conflicts: Array<DualFormatConflict>;
  txtSplitPreview: TxtSplitPreview | null;
  errors: Array<InspectionIssue<InspectionErrorCode>>;
  warnings: Array<InspectionIssue<InspectionWarningCode>>;
  ignoredSystemFilesCount: number;
  totalFiles: number;
  totalBytes: number;
  canCommit: boolean;
}

export interface CommitSelection {
  selectedItemIds: Array<string>;
  conflictResolution?: {
    global?: ConflictFormatChoice;
    perConflictId?: Record<string, ConflictFormatChoice>;
  };
  txtSplitRegex?: string;
  splitTxt?: boolean;
  txtChapterIndices?: Array<number>;
  autoPublish?: boolean;
  publishWork?: boolean;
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

export type SubmissionTransport = Pick<
  UploadTransport,
  'initChapterUpload' | 'presignChapterUpload' | 'commitChapterUpload' | 'putObject'
> & {
  submit: true;
};

export interface UploadEngineDeps {
  transport: UploadTransport | SubmissionTransport;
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
  inspect: (input: UploadInputSource, context: InspectionContext) => Promise<InspectionResult>;
  previewTxtSplit: (inspectionId: string, pattern: string) => Promise<TxtSplitPreview>;
  commit: (inspectionId: string, selection: CommitSelection) => Promise<string>;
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

export const takeUploadFiles = (input: HTMLInputElement) => {
  const files = [...(input.files ?? [])];
  input.value = '';
  return files;
};
export const defaultUploadIds = ({ items, context }: InspectionResult) => {
  const ids = items.filter((i) => i.selectedByDefault).map((i) => i.itemId);
  return context.replaceChapterId === undefined ? ids : ids.slice(0, 1);
};
export const uploadSelection = (
  scan: InspectionResult | null | undefined,
  selected: ReadonlySet<string>,
  choices: Record<string, ConflictFormatChoice>,
) => {
  const conflicts = scan?.conflicts.filter((c) => selected.has(c.itemId)) ?? [];
  const selection: CommitSelection = {
    selectedItemIds: scan?.items.filter((i) => selected.has(i.itemId)).map((i) => i.itemId) ?? [],
    conflictResolution: conflicts.length ? { perConflictId: choices } : undefined,
  };
  return {
    conflicts,
    selection,
    ready:
      !!scan?.canCommit &&
      selection.selectedItemIds.length > 0 &&
      conflicts.every((c) => !!choices[c.conflictId]),
  };
};
