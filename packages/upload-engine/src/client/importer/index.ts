/**
 * 扁平本地章节导入子入口（@moelian/upload-engine/client/importer），仅由预检弹窗按需加载。
 * 统一导出章节导入器、轻量 CJK 文本解码、TXT 正则分章以及预检结果与错误码类型。
 */

export { createChapterImporter, inspectUploadInput } from './chapter-importer.ts';
export type { InspectInputOutcome, InspectionSessionData } from './chapter-importer.ts';
export { decodeBytes, decodeZipFilename } from './encoding.ts';
export type { DecodedTextResult } from './encoding.ts';
export { DEFAULT_TXT_SPLIT_REGEX_SOURCE, splitTxtWithRegex } from './txt-split.ts';
export type { TxtSplitResult } from './txt-split.ts';
export { INSPECTION_ERROR_CODES, INSPECTION_WARNING_CODES } from './types.ts';
export type {
  ChapterImporter,
  CommitSelection,
  ConflictFormatChoice,
  DragEventInput,
  DualFormatConflict,
  InputParadigm,
  InspectionContext,
  InspectionErrorCode,
  InspectionIssue,
  InspectionIssueCode,
  InspectionItem,
  InspectionResult,
  InspectionWarningCode,
  TxtSplitChapterPreview,
  TxtSplitPreview,
  UploadInputSource,
} from './types.ts';
