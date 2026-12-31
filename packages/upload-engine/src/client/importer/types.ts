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

/** 章节体检上下文；省略 `replaceChapterId` 表示新建模式，传入则锁定为单章原位替换模式。 */
export interface InspectionContext {
  workId: number;
  contentType: ContentType;
  /** 仅单章替换模式传入；传入后若体检识别出多话会直接返回阻断错误。 */
  replaceChapterId?: number;
  /** 单章替换模式下的兜底展示标题。 */
  replaceChapterTitle?: string;
}

/** 体检识别出的扁平输入范式：多话漫画、单话漫画或小说导入。 */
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

/** 预检弹窗确认提交时的用户选择载荷，供 {@link ChapterImporter.buildUploadPlan} 生成上传计划。 */
export interface CommitSelection {
  /** 待上传的体检条目 ID 列表（重复 ID 会自动去重，至少需包含 1 项）。 */
  selectedItemIds: Array<string>;

  /** 同名 `.txt` 与 `.docx` 双格式冲突裁决；单条 `perConflictId` 优先级高于 `global`。 */
  conflictResolution?: {
    global?: ConflictFormatChoice;
    perConflictId?: Record<string, ConflictFormatChoice>;
  };

  /** 单 `.txt` 分章模式下覆盖预览阶段使用的最终正则源码；省略时沿用最近一次预览正则。 */
  txtSplitRegex?: string;

  /**
   * 章节提交后是否自动发布章节。
   *
   * @default false
   */
  autoPublish?: boolean;

  /**
   * 章节提交后是否同步将所属作品发布。
   *
   * @default false
   */
  publishWork?: boolean;
}

/** 本地文件体检、正则分章预览与惰性上传计划生成器。 */
export interface ChapterImporter {
  /**
   * 体检拖拽事件、目录选择或文件列表，并将可提交的惰性读取上下文缓存为一次体检会话。
   *
   * 体检阶段自动过滤 `__MACOSX` / `.DS_Store` 等系统文件，执行魔数校验与 ZIP 炸弹 / 嵌套深度检查，
   * 并按原生自然序排列候选章节；除非进入长篇单 `.txt` 解码路径，否则不会把原图全部解压进内存。
   *
   * @returns 含 `inspectionId`、阻断错误、告警与候选章节列表的体检结果；仅 `canCommit === true` 时允许提交
   */
  inspect: (input: UploadInputSource, context: InspectionContext) => Promise<InspectionResult>;

  /**
   * 基于已缓存的体检会话重跑长篇单 `.txt` 正则分章预览，并同步更新会话内的当前正则。
   *
   * 复用首次体检时已解码的文本缓存，无需重新读取磁盘或再次检测字符编码；正则语法非法时不会抛错，
   * 而是通过返回结果中的 `isValidPattern: false` 与 `patternError` 告知界面即时提示。
   *
   * @throws {Error} 当 `inspectionId` 对应的会话不存在或不属于单 `.txt` 分章模式时抛出
   */
  previewTxtSplit: (inspectionId: string, pattern: string) => Promise<TxtSplitPreview>;

  /**
   * 按用户勾选、正则规则与双格式冲突裁决生成最终的惰性 {@link ChapterUploadPlan}。
   *
   * 本调用会**消费并移除**对应的 `inspectionId` 会话，同一会话不可重复提交；
   * 产出的 `sourceReader` 仍保持惰性，直到队列调度到对应章节时才真正读取字节。
   *
   * @throws {Error} 当会话不存在/已消费、存在阻断错误、未裁决双格式冲突、正则非法或超章数上限时抛出
   */
  buildUploadPlan: (inspectionId: string, selection: CommitSelection) => ChapterUploadPlan;

  /** 清空全部已缓存的体检会话与文本引用，推荐在预检弹窗关闭或销毁时调用以释放内存。 */
  clear: () => void;
}
