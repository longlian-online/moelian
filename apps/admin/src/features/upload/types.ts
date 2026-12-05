import type { ContentType, PublishStatus } from '@moelian/contracts/common';

import type { UploadSummaryState } from './kernel/summary';

export interface ImportSource {
  readonly name: string;
  readonly file: File;
}

export interface ProcessedImportFile {
  sourceName: string;
  blob: Blob | null;
  previewUrl?: string | null;
  size: number;
  hash: string;
  sourceHash: string;
  error?: string;
  original?: boolean;
  originalSize?: number;
}

export interface PreparedImportChapter {
  clientId: string;
  title: string;
  sourceName: string;
  sourceHash: string;
  files: Array<ProcessedImportFile>;
  error?: string;
  uploadError?: string;
  completed?: boolean;
  chapterId?: number;
  pageCount?: number | null;
  wordCount?: number | null;
  published?: boolean;
}

export interface WorkerNovelImage {
  readonly name: string;
  readonly blob: Blob;
}

export type WorkerRequest =
  | {
      readonly type: 'manga';
      readonly sources: Array<ImportSource>;
      readonly originalSources?: Array<string>;
    }
  | { readonly type: 'novel'; readonly sources: Array<ImportSource> };

export type WorkerResponse =
  | {
      readonly type: 'progress';
      readonly message: string;
      readonly done: number;
      readonly total: number;
    }
  | { readonly type: 'manga-item'; readonly file: ProcessedImportFile }
  | {
      readonly type: 'novel-item';
      readonly sourceName: string;
      readonly sourceHash: string;
      readonly html: string;
      readonly images: Array<WorkerNovelImage>;
      readonly error?: string;
    }
  | { readonly type: 'done' }
  | { readonly type: 'error'; readonly message: string };

export interface UploadWorkTarget {
  readonly workId: number;
  readonly workTitle: string;
  readonly contentType: ContentType;
  readonly workStatus: PublishStatus;
}

export interface UploadReplaceTarget {
  readonly id: number;
  readonly title: string;
  readonly status?: PublishStatus;
}

export interface UploadFileStatus {
  readonly state: UploadSummaryState;
  readonly error?: string;
  readonly progress?: number;
}

interface UploadRecoveryFileRecord {
  readonly name: string;
  readonly size: number;
  readonly hash: string;
  readonly sourceName: string;
  readonly sourceHash: string;
  readonly original?: boolean;
}

interface UploadRecoveryChapterRecord {
  readonly clientId: string;
  readonly chapterId?: number;
  readonly title: string;
  readonly sourceName: string;
  readonly sourceHash: string;
  readonly files: Array<UploadRecoveryFileRecord>;
}

export interface UploadRecoveryRecord {
  readonly ownerId?: number;
  readonly requestId: string;
  readonly batchId: string | null;
  readonly contentType: ContentType;
  readonly chapters: Array<UploadRecoveryChapterRecord>;
}

type UploadTaskMode = 'batch' | 'replace';

export type UploadTaskStatus =
  | 'idle'
  | 'queued-processing'
  | 'processing'
  | 'review'
  | 'queued-upload'
  | 'uploading'
  | 'partial-failed'
  | 'completed'
  | 'failed';

export type UploadDrawerMode = 'standard' | 'workbench';

export interface UploadTask {
  readonly id: string;
  readonly work: UploadWorkTarget;
  readonly mode: UploadTaskMode;
  readonly replaceTarget: UploadReplaceTarget | null;
  readonly status: UploadTaskStatus;
  readonly phase: string;
  readonly error: string;
  readonly progress: number;
  readonly total: number;
  readonly prepared: boolean;
  readonly chapters: Array<PreparedImportChapter>;
  readonly fileStates: Record<string, UploadFileStatus>;
  readonly recovery: UploadRecoveryRecord | null;
  readonly ignoredCount: number;
  readonly createdAt: number;
}
