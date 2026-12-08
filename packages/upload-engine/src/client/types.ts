import type {
  AdminResourceUploadType,
  ContentType,
  SuggestedWorkMeta,
} from '@moelian/contracts/common';

import type { UploadIdbStore } from './idb-store.ts';
import type { UploadOpfsStore } from './opfs-store.ts';
import type { UploadTransport } from './transport.ts';
import type { ProcessorWorkerApi } from './worker-types.ts';

export { ADMIN_ASSET_ACCEPT } from '../core/mime.ts';
export { DEFAULT_TXT_SPLIT_REGEX_SOURCE } from './txt-split.ts';

export interface DragEventInput {
  readonly type: string;
  readonly dataTransfer: {
    readonly items: ArrayLike<{
      readonly kind: string;
      readonly getAsFile: () => File | null;
      readonly webkitGetAsEntry?: () => unknown;
    }> | null;
    readonly files?: ArrayLike<File> | null;
  } | null;
}

export type UploadInputSource = DragEvent | DragEventInput | FileList | ReadonlyArray<File>;

export type InspectionContext =
  | { readonly mode: 'inbox' }
  | {
      readonly mode: 'work';
      readonly workId: number;
      readonly contentType: ContentType;
      readonly replaceChapterId?: number;
      readonly replaceChapterTitle?: string;
    };

export type InputParadigm = 'A_BUNDLE' | 'B_MANGA_MULTI' | 'C_MANGA_SINGLE' | 'D_NOVEL';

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
  TAIL_PAGE_FLAGGED: 'TAIL_PAGE_FLAGGED',
} as const;

export type InspectionWarningCode =
  (typeof INSPECTION_WARNING_CODES)[keyof typeof INSPECTION_WARNING_CODES];

export type InspectionIssueCode = InspectionErrorCode | InspectionWarningCode;

export interface InspectionIssue<TCode extends string = InspectionIssueCode> {
  readonly code: TCode;
  readonly message: string;
  readonly path?: string;
}

export type ConflictFormatChoice = 'docx' | 'txt';

export interface DualFormatConflict {
  readonly conflictId: string;
  readonly itemId: string;
  readonly stem: string;
  readonly title: string;
  readonly txtFileName: string;
  readonly txtSize: number;
  readonly docxFileName: string;
  readonly docxSize: number;
}

export interface TxtSplitChapterPreview {
  readonly index: number;
  readonly title: string;
  readonly charCount: number;
  readonly previewText: string;
}

export interface TxtSplitPreview {
  readonly sourceFileName: string;
  readonly detectedEncoding: string;
  readonly pattern: string;
  readonly isValidPattern: boolean;
  readonly patternError?: string;
  readonly chapters: ReadonlyArray<TxtSplitChapterPreview>;
}

export interface InspectionItem {
  readonly itemId: string;
  readonly title: string;
  readonly rawSourceName: string;
  readonly contentType: ContentType;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly sortHint: number;
  readonly flaggedTailPageCount: number;
  readonly suggestedMeta?: SuggestedWorkMeta;
  readonly conflictId?: string;
  readonly selectedByDefault: boolean;
}

export interface InspectionResult {
  readonly inspectionId: string;
  readonly context: InspectionContext;
  readonly paradigm: InputParadigm | null;
  readonly sourceBundleName?: string;
  readonly items: ReadonlyArray<InspectionItem>;
  readonly conflicts: ReadonlyArray<DualFormatConflict>;
  readonly txtSplitPreview: TxtSplitPreview | null;
  readonly errors: ReadonlyArray<InspectionIssue<InspectionErrorCode>>;
  readonly warnings: ReadonlyArray<InspectionIssue<InspectionWarningCode>>;
  readonly ignoredSystemFilesCount: number;
  readonly flaggedTailPageCount: number;
  readonly totalFiles: number;
  readonly totalBytes: number;
  readonly canCommit: boolean;
}

export interface CommitSelection {
  readonly selectedItemIds: ReadonlyArray<string>;
  readonly conflictResolution?: {
    readonly global?: ConflictFormatChoice;
    readonly perConflictId?: Readonly<Record<string, ConflictFormatChoice>>;
  };
  readonly txtSplitRegex?: string;
  readonly autoPromote?: boolean;
  readonly autoPublish?: boolean;
  readonly publishWork?: boolean;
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
  | 'sealing'
  | 'ready'
  | 'promoting'
  | 'promoted'
  | 'failed'
  | 'cancelled';

export interface UploadUnitCapabilities {
  readonly canRetry: boolean;
  readonly canCancel: boolean;
}

export interface UploadUnitCoreFields {
  readonly unitClientId: string;
  readonly requestId: string;
  readonly stagingUnitId: string | null;
  readonly version: number | null;
  readonly title: string;
  readonly contentType: ContentType;
  readonly sortHint: number;
  readonly suggestedMeta?: SuggestedWorkMeta;
  readonly status: UploadUnitStatus;
  readonly chapterId: number | null;
  readonly pageCount: number | null;
  readonly wordCount: number | null;
  readonly published: boolean;
  readonly needsReselect: boolean;
  readonly error: string | null;
}

export interface UploadUnitSnapshot extends UploadUnitCoreFields {
  readonly progressPercent: number;
  readonly totalBytes: number;
  readonly uploadedBytes: number;
  readonly totalFiles: number;
  readonly uploadedFiles: number;
  readonly flaggedTailPageCount: number;
  readonly capabilities: UploadUnitCapabilities;
}

export interface UploadJobCapabilities {
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canRetry: boolean;
  readonly canCancel: boolean;
  readonly canDismiss: boolean;
}

export interface UploadJobCoreFields {
  readonly jobId: string;
  readonly mode: 'inbox' | 'work';
  readonly batchKey: string | null;
  readonly sourceBundleName: string | null;
  readonly workId: number | null;
  readonly replaceChapterId: number | null;
  readonly autoPromote: boolean;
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
  readonly restored: boolean;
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
  readonly restoredPendingCount: number;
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
  readonly opfsAvailable: boolean;
  readonly restoredPendingCount: number;
}

export interface AssetUploadProgressDetail {
  readonly percent: number;
  readonly loaded: number;
  readonly total: number;
  readonly bytesPerSecond: number;
}

export interface UploadAssetOptions {
  readonly kind: AdminResourceUploadType;
  readonly encodeWebp?: boolean;
  readonly onProgress?: (pct: number, detail: AssetUploadProgressDetail) => void;
  readonly signal?: AbortSignal;
}

export interface UploadAssetResult {
  readonly resourceId: number;
  readonly url: string;
}

export interface AppendStagingPagesProgress {
  readonly phase: 'processing' | 'uploading' | 'committing';
  readonly completedFiles: number;
  readonly totalFiles: number;
  readonly percent: number;
}

export interface AppendStagingPagesOptions {
  readonly version: number;
  readonly existingFileCount?: number;
  readonly beforePresign?: () => Promise<number | null>;
  readonly onProgress?: (progress: AppendStagingPagesProgress) => void;
  readonly signal?: AbortSignal;
}

export interface AppendStagingPagesResult {
  readonly unitId: string;
  readonly version: number;
  readonly pageCount: number;
  readonly appendedCount: number;
  readonly appendedFileIds: ReadonlyArray<string>;
  readonly flaggedCount: number;
  readonly skippedZeroByteCount: number;
}

export interface UnitSealedEvent {
  readonly jobId: string;
  readonly unitClientId: string;
  readonly stagingUnitId: string;
  readonly version: number;
  readonly workId: number | null;
  readonly title: string;
  readonly contentType: ContentType;
  readonly pageCount: number | null;
  readonly wordCount: number | null;
}

export interface UnitPromotedEvent {
  readonly jobId: string;
  readonly unitClientId: string;
  readonly stagingUnitId: string;
  readonly workId: number;
  readonly chapterId: number;
  readonly title: string;
  readonly contentType: ContentType;
  readonly pageCount: number | null;
  readonly wordCount: number | null;
  readonly published: boolean;
  readonly workPublished: boolean;
}

export interface JobCompletedEvent {
  readonly jobId: string;
  readonly mode: 'inbox' | 'work';
  readonly status: Extract<
    UploadJobStatus,
    'completed' | 'partial-failed' | 'failed' | 'cancelled'
  >;
  readonly workId: number | null;
  readonly replaceChapterId: number | null;
  readonly autoPromote: boolean;
  readonly autoPublish: boolean;
  readonly completedUnits: number;
  readonly failedUnits: number;
  readonly totalUnits: number;
  readonly promotedCount: number;
  readonly publishedCount: number;
  readonly fatalAuthError: boolean;
  readonly error: string | null;
}

export interface UploadEngineDeps {
  readonly transport: UploadTransport;
  readonly getSessionNamespace?: () => string;
  readonly isFatalAuthError?: (error: unknown) => boolean;
  readonly formatErrorMessage?: (error: unknown) => string;
  readonly onUnitSealed?: (event: UnitSealedEvent) => void;
  readonly onUnitPromoted?: (event: UnitPromotedEvent) => void;
  readonly onJobCompleted?: (event: JobCompletedEvent) => void;
  readonly workerConcurrency?: number;
  readonly retryMinTimeoutMs?: number;
  readonly signatureRefreshIntervalMs?: number;
  readonly now?: () => number;
  readonly processorOverride?: ProcessorWorkerApi;
  readonly createWorker?: () => Worker;
  readonly idbStore?: UploadIdbStore;
  readonly opfsStore?: UploadOpfsStore;
}

export interface UploadEngine {
  readonly inspect: (
    input: UploadInputSource,
    context: InspectionContext,
  ) => Promise<InspectionResult>;
  readonly previewTxtSplit: (inspectionId: string, pattern: string) => Promise<TxtSplitPreview>;
  readonly commit: (inspectionId: string, selection: CommitSelection) => Promise<string>;
  readonly control: (jobId: string, action: UploadJobControlAction) => Promise<void>;
  readonly uploadAsset: (file: File, options: UploadAssetOptions) => Promise<UploadAssetResult>;
  readonly appendStagingPages: (
    unitId: string,
    input: UploadInputSource,
    options: AppendStagingPagesOptions,
  ) => Promise<AppendStagingPagesResult>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => UploadEngineSnapshot;
  readonly restorePendingJobs: (options?: { readonly autoResume?: boolean }) => Promise<void>;
  readonly resetSession: (options?: { readonly purgeStorage?: boolean }) => Promise<void>;
  readonly dispose: () => Promise<void>;
}
