import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { ContentType } from '@moelian/contracts/common';

import { formatByteLimit } from '../../core/upload-utils.ts';
import type { LazyChapterContentReader } from '../types.ts';
import type { RawInputFile } from './input-collector.ts';
import { clampChapterTitle } from './txt-split.ts';
import { INSPECTION_ERROR_CODES, INSPECTION_WARNING_CODES } from './types.ts';
import type {
  DualFormatConflict,
  InputParadigm,
  InspectionContext,
  InspectionErrorCode,
  InspectionIssue,
  InspectionItem,
  InspectionResult,
  InspectionWarningCode,
  TxtSplitPreview,
} from './types.ts';

interface ConflictSourceReaders {
  conflictId: string;
  txtReader: LazyChapterContentReader;
  docxReader: LazyChapterContentReader;
}

interface InspectedChapterItem {
  item: InspectionItem;
  reader: LazyChapterContentReader;
  conflictSources?: ConflictSourceReaders;
}

export interface TxtSplitSessionSource {
  itemId: string;
  sourceFileName: string;
  detectedEncoding: string;
  fullText: string;
  currentPattern: string;
}

export interface InspectionSessionData {
  context: InspectionContext;
  sourceBundleName?: string;
  items: Map<string, InspectedChapterItem>;
  canCommit: boolean;
  txtSplitSource?: TxtSplitSessionSource;
}

export interface InspectInputOutcome {
  result: InspectionResult;
  session: InspectionSessionData;
}

export interface InspectModalityInput {
  inspectionId: string;
  files: Array<RawInputFile>;
  context: InspectionContext;
  errors: Array<InspectionIssue<InspectionErrorCode>>;
  warnings: Array<InspectionIssue<InspectionWarningCode>>;
  initialIgnored: number;
}

interface ChapterConflictInfo {
  stem: string;
  txtFileName: string;
  txtSize: number;
  txtReader: LazyChapterContentReader;
  docxFileName: string;
  docxSize: number;
  docxReader: LazyChapterContentReader;
}

export interface InternalChapterDraft {
  title: string;
  rawSourceName: string;
  contentType: ContentType;
  fileCount: number;
  totalBytes: number;
  reader: LazyChapterContentReader;
  conflict?: ChapterConflictInfo;
}

export const finalizeInspection = (params: {
  inspectionId: string;
  context: InspectionContext;
  paradigm: InputParadigm | null;
  sourceBundleName?: string;
  drafts: Array<InternalChapterDraft>;
  errors: Array<InspectionIssue<InspectionErrorCode>>;
  warnings: Array<InspectionIssue<InspectionWarningCode>>;
  ignoredSystemFilesCount: number;
  txtSplitPreview: TxtSplitPreview | null;
  txtSplitSource?: Omit<TxtSplitSessionSource, 'itemId'>;
}): InspectInputOutcome => {
  const {
    inspectionId,
    context,
    paradigm,
    sourceBundleName,
    drafts,
    errors,
    warnings,
    ignoredSystemFilesCount,
    txtSplitPreview,
    txtSplitSource,
  } = params;

  const isReplace = context.replaceChapterId !== undefined;
  if (isReplace && drafts.length > 1) {
    errors.push({
      code: INSPECTION_ERROR_CODES.REPLACE_REQUIRES_SINGLE_CHAPTER,
      message: `单章替换模式仅允许上传 1 个章节，当前识别出 ${drafts.length} 个章节`,
    });
  }

  if (drafts.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
    errors.push({
      code: INSPECTION_ERROR_CODES.TOO_MANY_CHAPTERS,
      message: `单次最多导入 ${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT} 个章节，当前识别出 ${drafts.length} 个`,
    });
  }

  let totalFiles = 0;
  let totalBytes = 0;
  for (const draft of drafts) {
    if (draft.fileCount <= 0) {
      errors.push({
        code: INSPECTION_ERROR_CODES.EMPTY_CHAPTER,
        message: `章节「${draft.title}」不包含有效文件`,
      });
    }
    if (draft.fileCount > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
      errors.push({
        code: INSPECTION_ERROR_CODES.TOO_MANY_FILES_IN_CHAPTER,
        message: `章节「${draft.title}」包含 ${draft.fileCount} 个文件，超过单章上限（${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER}）`,
      });
    }
    totalFiles += draft.fileCount;
    totalBytes += draft.totalBytes;
  }

  if (totalFiles > UPLOAD_LIMITS.MAX_BATCH_FILES) {
    errors.push({
      code: INSPECTION_ERROR_CODES.TOO_MANY_FILES_IN_CHAPTER,
      message: `本批次文件总数（${totalFiles}）超过单批上限（${UPLOAD_LIMITS.MAX_BATCH_FILES}）`,
    });
  }
  if (totalBytes > UPLOAD_LIMITS.MAX_BATCH_BYTES) {
    errors.push({
      code: INSPECTION_ERROR_CODES.INPUT_FILE_TOO_LARGE,
      message: `本批次总大小超过单批上限（${formatByteLimit(UPLOAD_LIMITS.MAX_BATCH_BYTES)}）`,
    });
  }

  const items: Array<InspectionItem> = [];
  const itemMap = new Map<string, InspectedChapterItem>();
  const conflicts: Array<DualFormatConflict> = [];

  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index];
    if (!draft) {
      continue;
    }
    const itemId = `item_${index + 1}`;
    const effectiveTitle =
      isReplace &&
      drafts.length === 1 &&
      context.replaceChapterTitle !== undefined &&
      context.replaceChapterTitle.trim().length > 0
        ? clampChapterTitle(context.replaceChapterTitle)
        : clampChapterTitle(draft.title);

    let conflictId: string | undefined;
    let conflictSources: ConflictSourceReaders | undefined;

    if (draft.conflict !== undefined) {
      conflictId = `conflict_${conflicts.length + 1}`;
      conflicts.push({
        conflictId,
        itemId,
        stem: draft.conflict.stem,
        title: effectiveTitle,
        txtFileName: draft.conflict.txtFileName,
        txtSize: draft.conflict.txtSize,
        docxFileName: draft.conflict.docxFileName,
        docxSize: draft.conflict.docxSize,
      });
      warnings.push({
        code: INSPECTION_WARNING_CODES.DUAL_FORMAT_CONFLICT,
        message: `章节「${effectiveTitle}」同时存在 .txt 与 .docx，提交前请明确选择保留格式`,
      });
      conflictSources = {
        conflictId,
        txtReader: draft.conflict.txtReader,
        docxReader: draft.conflict.docxReader,
      };
    }

    const item: InspectionItem = {
      itemId,
      title: effectiveTitle,
      rawSourceName: draft.rawSourceName,
      contentType: draft.contentType,
      fileCount: draft.fileCount,
      totalBytes: draft.totalBytes,
      sortHint: index,
      conflictId,
      selectedByDefault: true,
    };

    items.push(item);
    itemMap.set(itemId, {
      item,
      reader: draft.reader,
      conflictSources,
    });
  }

  const firstItem = items[0];
  const resolvedTxtSplitSource: TxtSplitSessionSource | undefined =
    txtSplitSource !== undefined && firstItem !== undefined
      ? { ...txtSplitSource, itemId: firstItem.itemId }
      : undefined;

  const canCommit = errors.length === 0 && items.length > 0;
  const result: InspectionResult = {
    inspectionId,
    context,
    paradigm,
    sourceBundleName,
    items,
    conflicts,
    txtSplitPreview,
    errors,
    warnings,
    ignoredSystemFilesCount,
    totalFiles,
    totalBytes,
    canCommit,
  };

  const session: InspectionSessionData = {
    context,
    sourceBundleName,
    items: itemMap,
    canCommit,
    txtSplitSource: resolvedTxtSplitSource,
  };

  return { result, session };
};
