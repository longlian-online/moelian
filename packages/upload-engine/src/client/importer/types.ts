import type { ContentType } from '@moelian/contracts/common';

import type { ChapterUploadPlan } from '../types.ts';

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

export type InputParadigm = 'MANGA_MULTI' | 'MANGA_SINGLE' | 'NOVEL';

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
  autoPublish?: boolean;
  publishWork?: boolean;
}

export interface ChapterImporter {
  inspect: (input: UploadInputSource, context: InspectionContext) => Promise<InspectionResult>;
  previewTxtSplit: (inspectionId: string, pattern: string) => Promise<TxtSplitPreview>;
  buildUploadPlan: (inspectionId: string, selection: CommitSelection) => ChapterUploadPlan;
  clear: () => void;
}
