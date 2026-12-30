/**
 * 扁平章节导入器的输入输出契约、体检错误/警告码及接口类型定义。
 * 衔接管理后台预检弹窗与纯上传引擎的 ChapterUploadPlan。
 */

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

/** 扁平章节导入器接口，管理体检会话缓存、TXT 正则预览与上传计划构建。 */
export interface ChapterImporter {
  /** 扫描并校验用户拖入或选择的文件/目录/ZIP，返回预检报告并缓存会话。 */
  inspect: (input: UploadInputSource, context: InspectionContext) => Promise<InspectionResult>;
  /** 使用新的正则表达式对单本长篇 TXT 实时重新切分并返回章节预览。 */
  previewTxtSplit: (inspectionId: string, pattern: string) => Promise<TxtSplitPreview>;
  /** 根据用户勾选的章节、双格式冲突选择与分章规则，生成并消费体检会话产出上传计划。 */
  buildUploadPlan: (inspectionId: string, selection: CommitSelection) => ChapterUploadPlan;
  /** 清空所有缓存的体检会话（如登出或弹窗重置时调用）。 */
  clear: () => void;
}
