/**
 * 扁平章节导入编排器，将本地文件/目录/单层 ZIP 转化为预检报告与确定性 ChapterUploadPlan。
 * 支持单层漫画单/多话与小说 .txt/.docx（含单 TXT 正则分章与同名双格式冲突择一），拒绝嵌套 ZIP 与深层混杂目录。
 */

import { uuidv7 } from 'uuidv7';

import { ContentType, isAllowedMangaExt, UPLOAD_LIMITS } from '@moelian/contracts/common';

import { compareNatural, DEFAULT_FALLBACK_TITLE } from '../../core/file-names.ts';
import { extractFileStem } from '../../core/key-layout.ts';
import { formatByteLimit } from '../../core/upload-utils.ts';
import { toBlobFromBytes } from '../engine-state.ts';
import type {
  ChapterUploadPlan,
  ChapterUploadPlanItem,
  LazyChapterContentReader,
} from '../types.ts';
import { decodeBytes } from './encoding.ts';
import {
  clampChapterTitle,
  DEFAULT_TXT_SPLIT_REGEX_SOURCE,
  splitTxtWithRegex,
} from './txt-split.ts';
import { INSPECTION_ERROR_CODES, INSPECTION_WARNING_CODES } from './types.ts';
import type {
  ChapterImporter,
  CommitSelection,
  DualFormatConflict,
  InputParadigm,
  InspectionContext,
  InspectionErrorCode,
  InspectionIssue,
  InspectionItem,
  InspectionResult,
  InspectionWarningCode,
  TxtSplitPreview,
  UploadInputSource,
} from './types.ts';
import {
  collectInputFiles,
  createFilesChapterReader,
  createZipEntriesChapterReader,
  indexSingleLevelZipArchive,
  isArchiveExt,
  isNovelSourceExt,
  stripSingleWrapperDir,
  validateInputFileMagic,
} from './vfs.ts';
import type { RawInputFile } from './vfs.ts';

const MAX_INSPECTION_SESSIONS = 20;
const TEXT_ENCODER = new TextEncoder();

interface ConflictSourceReaders {
  conflictId: string;
  txtName: string;
  txtReader: LazyChapterContentReader;
  docxName: string;
  docxReader: LazyChapterContentReader;
}

interface InspectedChapterItem {
  item: InspectionItem;
  reader: LazyChapterContentReader;
  conflictSources?: ConflictSourceReaders;
}

interface TxtSplitSessionSource {
  itemId: string;
  sourceFileName: string;
  detectedEncoding: string;
  fullText: string;
  currentPattern: string;
}

export interface InspectionSessionData {
  inspectionId: string;
  context: InspectionContext;
  paradigm: InputParadigm | null;
  sourceBundleName?: string;
  items: Map<string, InspectedChapterItem>;
  orderedItemIds: Array<string>;
  conflicts: Array<DualFormatConflict>;
  canCommit: boolean;
  txtSplitSource?: TxtSplitSessionSource;
}

export interface InspectInputOutcome {
  result: InspectionResult;
  session: InspectionSessionData;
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

interface InternalChapterDraft {
  title: string;
  rawSourceName: string;
  contentType: ContentType;
  fileCount: number;
  totalBytes: number;
  reader: LazyChapterContentReader;
  conflict?: ChapterConflictInfo;
}

interface NovelSourceEntry {
  name: string;
  relativePath: string;
  ext: 'txt' | 'docx';
  size: number;
  reader: LazyChapterContentReader;
}

/** 将长篇 TXT 正则切分出的单章正文封装为内存级惰性章节读取器。 */
const createInMemoryTxtChapterReader = (title: string, text: string): LazyChapterContentReader => {
  const bytes = TEXT_ENCODER.encode(text);
  const fileName = `${title}.txt`;
  return {
    open: async () => ({
      entries: [
        {
          name: fileName,
          relativePath: fileName,
          size: bytes.byteLength,
          readBytes: async () => bytes,
          readBlob: async () => toBlobFromBytes(bytes, 'text/plain; charset=utf-8'),
        },
      ],
      close: async () => undefined,
    }),
  };
};

/** 判定剥离顶层包裹目录后的漫画路径集合是 0 层平铺、1 层并列章节目录还是非法深层/混杂结构。 */
const resolveMangaDirectoryDepth = (
  strippedPaths: Array<string>,
):
  | { kind: 'flat' }
  | { kind: 'grouped'; groups: Map<string, Array<number>> }
  | { kind: 'invalid' } => {
  let hasFlat = false;
  const groups = new Map<string, Array<number>>();

  for (let index = 0; index < strippedPaths.length; index += 1) {
    const itemPath = strippedPaths[index] ?? '';
    const segments = itemPath.split('/');
    if (segments.length === 1) {
      hasFlat = true;
    } else if (segments.length === 2) {
      const dirName = segments[0] ?? '';
      const bucket = groups.get(dirName);
      if (bucket !== undefined) {
        bucket.push(index);
      } else {
        groups.set(dirName, [index]);
      }
    } else {
      return { kind: 'invalid' };
    }
  }

  if (hasFlat && groups.size > 0) {
    return { kind: 'invalid' };
  }
  if (hasFlat) {
    return { kind: 'flat' };
  }
  return { kind: 'grouped', groups };
};

/**
 * 汇总草稿章节并执行全局配额/替换模式/双格式冲突校验，生成预检结果与待提交会话数据。
 * 任意阻断错误存在或无有效章节时将 canCommit 置为 false。
 */
const finalizeInspection = (params: {
  inspectionId: string;
  context: InspectionContext;
  paradigm: InputParadigm | null;
  sourceBundleName?: string;
  drafts: Array<InternalChapterDraft>;
  errors: Array<InspectionIssue<InspectionErrorCode>>;
  warnings: Array<InspectionIssue<InspectionWarningCode>>;
  ignoredSystemFilesCount: number;
  txtSplitPreview: TxtSplitPreview | null;
  txtSplitSource?: TxtSplitSessionSource;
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
  const orderedItemIds: Array<string> = [];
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
        txtName: draft.conflict.txtFileName,
        txtReader: draft.conflict.txtReader,
        docxName: draft.conflict.docxFileName,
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
      ...(conflictId !== undefined ? { conflictId } : {}),
      selectedByDefault: true,
    };

    items.push(item);
    orderedItemIds.push(itemId);
    itemMap.set(itemId, {
      item,
      reader: draft.reader,
      ...(conflictSources !== undefined ? { conflictSources } : {}),
    });
  }

  const canCommit = errors.length === 0 && items.length > 0;
  const result: InspectionResult = {
    inspectionId,
    context,
    paradigm,
    ...(sourceBundleName !== undefined ? { sourceBundleName } : {}),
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
    inspectionId,
    context,
    paradigm,
    ...(sourceBundleName !== undefined ? { sourceBundleName } : {}),
    items: itemMap,
    orderedItemIds,
    conflicts,
    canCommit,
    ...(txtSplitSource !== undefined ? { txtSplitSource } : {}),
  };

  return { result, session };
};

/**
 * 按扁平漫画规则解析散图、单层章节目录或单层 ZIP，归类为 MANGA_SINGLE 或 MANGA_MULTI。
 * 禁止压缩包与散图混传、嵌套 ZIP 及超过 1 层的深目录，各章节与页序均按自然序稳定排列。
 */
const inspectMangaInput = async (
  inspectionId: string,
  files: Array<RawInputFile>,
  context: InspectionContext,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
  initialIgnored: number,
): Promise<InspectInputOutcome> => {
  let ignoredSystemFilesCount = initialIgnored;
  const archiveFiles = files.filter((file) => isArchiveExt(file.ext));
  const nonArchiveFiles = files.filter((file) => !isArchiveExt(file.ext));

  if (archiveFiles.length > 0 && nonArchiveFiles.length > 0) {
    errors.push({
      code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      message: '请勿将压缩包与散图混合上传，请统一上传压缩包或章节文件夹/图片',
    });
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  const drafts: Array<InternalChapterDraft> = [];

  if (archiveFiles.length > 0) {
    const sortedArchives = archiveFiles.toSorted((left, right) =>
      compareNatural(left.name, right.name),
    );
    const singleArchive = sortedArchives.length === 1 ? sortedArchives[0] : undefined;

    for (const archiveFile of sortedArchives) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 依次扫描压缩包目录头以保持确定性报错顺序
      const indexed = await indexSingleLevelZipArchive(archiveFile.file);
      ignoredSystemFilesCount += indexed.ignoredSystemFilesCount;
      warnings.push(...indexed.warnings);
      errors.push(...indexed.errors);
      if (indexed.errors.length > 0) {
        continue;
      }

      const invalidEntry = indexed.entries.find((entry) => !isAllowedMangaExt(entry.ext));
      if (invalidEntry !== undefined) {
        errors.push({
          code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
          message: `漫画压缩包内包含不受支持的文件：${invalidEntry.name}`,
          path: invalidEntry.normalizedPath,
        });
        continue;
      }

      if (indexed.entries.length === 0) {
        errors.push({
          code: INSPECTION_ERROR_CODES.EMPTY_CHAPTER,
          message: `压缩包 ${archiveFile.name} 中未发现有效图片`,
          path: archiveFile.relativePath,
        });
        continue;
      }

      const { wrapperDir, strippedPaths } = stripSingleWrapperDir(
        indexed.entries.map((entry) => entry.normalizedPath),
      );
      const structure = resolveMangaDirectoryDepth(strippedPaths);

      if (structure.kind === 'flat') {
        const sortedEntries = indexed.entries.toSorted((left, right) =>
          compareNatural(left.normalizedPath, right.normalizedPath),
        );
        const chapterTitle = wrapperDir ?? extractFileStem(archiveFile.name);
        drafts.push({
          title: chapterTitle,
          rawSourceName: archiveFile.name,
          contentType: ContentType.Manga,
          fileCount: sortedEntries.length,
          totalBytes: sortedEntries.reduce((sum, entry) => sum + entry.uncompressedSize, 0),
          reader: createZipEntriesChapterReader(
            archiveFile.file,
            sortedEntries.map((entry) => ({
              rawPath: entry.rawPath,
              name: entry.name,
              relativePath: entry.normalizedPath,
              size: entry.uncompressedSize,
            })),
          ),
        });
        continue;
      }

      if (structure.kind === 'grouped' && singleArchive !== undefined) {
        const sortedDirs = [...structure.groups.keys()].toSorted(compareNatural);
        for (const dirName of sortedDirs) {
          const indices = structure.groups.get(dirName) ?? [];
          const entries = indices
            .map((idx) => indexed.entries[idx])
            .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
            .toSorted((left, right) => compareNatural(left.normalizedPath, right.normalizedPath));
          drafts.push({
            title: dirName,
            rawSourceName: dirName,
            contentType: ContentType.Manga,
            fileCount: entries.length,
            totalBytes: entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0),
            reader: createZipEntriesChapterReader(
              archiveFile.file,
              entries.map((entry) => ({
                rawPath: entry.rawPath,
                name: entry.name,
                relativePath: entry.normalizedPath,
                size: entry.uncompressedSize,
              })),
            ),
          });
        }
        continue;
      }

      errors.push({
        code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
        message: `压缩包 ${archiveFile.name} 目录层级过深或结构混杂，请保持每话为一个平铺文件夹或单层 ZIP`,
        path: archiveFile.relativePath,
      });
    }

    const paradigm: InputParadigm | null =
      drafts.length > 1 ? 'MANGA_MULTI' : drafts.length === 1 ? 'MANGA_SINGLE' : null;
    return finalizeInspection({
      inspectionId,
      context,
      paradigm,
      sourceBundleName: singleArchive?.name,
      drafts,
      errors,
      warnings,
      ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  for (const file of nonArchiveFiles) {
    if (!isAllowedMangaExt(file.ext)) {
      errors.push({
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `漫画模式不支持文件格式：${file.name}`,
        path: file.relativePath,
      });
    }
  }
  if (errors.length > 0) {
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  const { wrapperDir, strippedPaths } = stripSingleWrapperDir(
    nonArchiveFiles.map((file) => file.relativePath),
  );
  const structure = resolveMangaDirectoryDepth(strippedPaths);

  if (structure.kind === 'invalid') {
    errors.push({
      code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      message: '目录层级过深或结构混杂，请保持每话为一个平铺文件夹或单层 ZIP',
    });
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  if (structure.kind === 'flat') {
    const sortedFiles = nonArchiveFiles.toSorted((left, right) =>
      compareNatural(left.relativePath, right.relativePath),
    );
    const firstFile = sortedFiles[0];
    const title =
      wrapperDir ??
      (firstFile !== undefined ? extractFileStem(firstFile.name) : DEFAULT_FALLBACK_TITLE);
    drafts.push({
      title,
      rawSourceName: wrapperDir ?? firstFile?.name ?? DEFAULT_FALLBACK_TITLE,
      contentType: ContentType.Manga,
      fileCount: sortedFiles.length,
      totalBytes: sortedFiles.reduce((sum, file) => sum + file.size, 0),
      reader: createFilesChapterReader(sortedFiles),
    });
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: 'MANGA_SINGLE',
      sourceBundleName: wrapperDir ?? undefined,
      drafts,
      errors,
      warnings,
      ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  const sortedDirs = [...structure.groups.keys()].toSorted(compareNatural);
  for (const dirName of sortedDirs) {
    const indices = structure.groups.get(dirName) ?? [];
    const chapterFiles = indices
      .map((idx) => nonArchiveFiles[idx])
      .filter((file): file is NonNullable<typeof file> => file !== undefined)
      .toSorted((left, right) => compareNatural(left.relativePath, right.relativePath));
    drafts.push({
      title: dirName,
      rawSourceName: dirName,
      contentType: ContentType.Manga,
      fileCount: chapterFiles.length,
      totalBytes: chapterFiles.reduce((sum, file) => sum + file.size, 0),
      reader: createFilesChapterReader(chapterFiles),
    });
  }

  return finalizeInspection({
    inspectionId,
    context,
    paradigm: drafts.length > 1 ? 'MANGA_MULTI' : 'MANGA_SINGLE',
    sourceBundleName: wrapperDir ?? undefined,
    drafts,
    errors,
    warnings,
    ignoredSystemFilesCount,
    txtSplitPreview: null,
  });
};

/** 提取相对路径的父目录部分，用于在同一目录下识别同名 .txt/.docx 冲突。 */
const getParentDir = (relativePath: string): string => {
  const slashIndex = relativePath.lastIndexOf('/');
  return slashIndex <= 0 ? '' : relativePath.slice(0, slashIndex);
};

/**
 * 解析小说散文件或单层小说 ZIP（仅限 .txt / .docx），单本 .txt 且非替换模式时自动生成正则分章预览。
 * 同目录同名 .txt 与 .docx 归入同一章节并标记双格式冲突，交由预检弹窗显式择一。
 */
const inspectNovelInput = async (
  inspectionId: string,
  files: Array<RawInputFile>,
  context: InspectionContext,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
  initialIgnored: number,
): Promise<InspectInputOutcome> => {
  let ignoredSystemFilesCount = initialIgnored;
  const sources: Array<NovelSourceEntry> = [];
  let sourceBundleName: string | undefined;

  for (const file of files) {
    if (isArchiveExt(file.ext)) {
      if (files.length === 1) {
        sourceBundleName = file.name;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- 依次扫描小说压缩包目录头
      const indexed = await indexSingleLevelZipArchive(file.file);
      ignoredSystemFilesCount += indexed.ignoredSystemFilesCount;
      warnings.push(...indexed.warnings);
      errors.push(...indexed.errors);
      if (indexed.errors.length > 0) {
        continue;
      }
      for (const entry of indexed.entries) {
        if (!isNovelSourceExt(entry.ext)) {
          errors.push({
            code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
            message: `小说模式仅支持 .txt / .docx，发现不受支持文件：${entry.name}`,
            path: entry.normalizedPath,
          });
          continue;
        }
        sources.push({
          name: entry.name,
          relativePath: entry.normalizedPath,
          ext: entry.ext,
          size: entry.uncompressedSize,
          reader: createZipEntriesChapterReader(file.file, [
            {
              rawPath: entry.rawPath,
              name: entry.name,
              relativePath: entry.normalizedPath,
              size: entry.uncompressedSize,
            },
          ]),
        });
      }
      continue;
    }

    if (!isNovelSourceExt(file.ext)) {
      errors.push({
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `小说模式仅支持 .txt / .docx，发现不受支持文件：${file.name}`,
        path: file.relativePath,
      });
      continue;
    }

    sources.push({
      name: file.name,
      relativePath: file.relativePath,
      ext: file.ext,
      size: file.size,
      reader: createFilesChapterReader([file]),
    });
  }

  if (errors.length > 0 || sources.length === 0) {
    if (errors.length === 0 && sources.length === 0) {
      errors.push({
        code: INSPECTION_ERROR_CODES.EMPTY_INPUT,
        message: '未发现有效的小说文件（仅支持 .txt / .docx）',
      });
    }
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      sourceBundleName,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  const singleSource = sources.length === 1 ? sources[0] : undefined;
  if (singleSource?.ext === 'txt' && context.replaceChapterId === undefined) {
    const contentSession = await singleSource.reader.open();
    let rawBytes: Uint8Array;
    try {
      const entry = contentSession.entries[0];
      rawBytes = entry !== undefined ? await entry.readBytes() : new Uint8Array();
    } finally {
      await contentSession.close();
    }
    const decoded = decodeBytes(rawBytes);
    const splitOutcome = splitTxtWithRegex(
      decoded.text,
      singleSource.name,
      decoded.encoding,
      DEFAULT_TXT_SPLIT_REGEX_SOURCE,
    );
    const draft: InternalChapterDraft = {
      title: extractFileStem(singleSource.name),
      rawSourceName: singleSource.name,
      contentType: ContentType.Novel,
      fileCount: 1,
      totalBytes: singleSource.size,
      reader: singleSource.reader,
    };
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: 'NOVEL',
      sourceBundleName: sourceBundleName ?? singleSource.name,
      drafts: [draft],
      errors,
      warnings,
      ignoredSystemFilesCount,
      txtSplitPreview: splitOutcome.preview,
      txtSplitSource: {
        itemId: 'item_1',
        sourceFileName: singleSource.name,
        detectedEncoding: decoded.encoding,
        fullText: decoded.text,
        currentPattern: DEFAULT_TXT_SPLIT_REGEX_SOURCE,
      },
    });
  }

  const conflictBuckets = new Map<
    string,
    { stem: string; txt?: NovelSourceEntry; docx?: NovelSourceEntry }
  >();
  for (const source of sources) {
    const stem = extractFileStem(source.name);
    const key = `${getParentDir(source.relativePath).toLowerCase()}::${stem.toLowerCase()}`;
    const existing = conflictBuckets.get(key) ?? { stem };
    if (source.ext === 'txt') {
      existing.txt = source;
    } else {
      existing.docx = source;
    }
    conflictBuckets.set(key, existing);
  }

  const sortedBuckets = [...conflictBuckets.values()].toSorted((left, right) => {
    const leftName = left.docx?.relativePath ?? left.txt?.relativePath ?? left.stem;
    const rightName = right.docx?.relativePath ?? right.txt?.relativePath ?? right.stem;
    return compareNatural(leftName, rightName);
  });

  const drafts: Array<InternalChapterDraft> = [];
  for (const bucket of sortedBuckets) {
    if (bucket.txt !== undefined && bucket.docx !== undefined) {
      drafts.push({
        title: bucket.stem,
        rawSourceName: bucket.docx.name,
        contentType: ContentType.Novel,
        fileCount: 1,
        totalBytes: Math.max(bucket.txt.size, bucket.docx.size),
        reader: bucket.docx.reader,
        conflict: {
          stem: bucket.stem,
          txtFileName: bucket.txt.name,
          txtSize: bucket.txt.size,
          txtReader: bucket.txt.reader,
          docxFileName: bucket.docx.name,
          docxSize: bucket.docx.size,
          docxReader: bucket.docx.reader,
        },
      });
      continue;
    }
    const entry = bucket.docx ?? bucket.txt;
    if (!entry) {
      continue;
    }
    drafts.push({
      title: bucket.stem,
      rawSourceName: entry.name,
      contentType: ContentType.Novel,
      fileCount: 1,
      totalBytes: entry.size,
      reader: entry.reader,
    });
  }

  return finalizeInspection({
    inspectionId,
    context,
    paradigm: 'NOVEL',
    sourceBundleName,
    drafts,
    errors,
    warnings,
    ignoredSystemFilesCount,
    txtSplitPreview: null,
  });
};

/**
 * 扁平导入核心体检入口：依次执行文件收集、魔数校验，再按漫画/小说模态分发结构分析。
 * 无副作用纯流程，返回前端展示用 InspectionResult 与导入器缓存用 InspectionSessionData。
 */
export const inspectUploadInput = async (
  inspectionId: string,
  input: UploadInputSource,
  context: InspectionContext,
): Promise<InspectInputOutcome> => {
  const collected = await collectInputFiles(input);
  const errors = [...collected.errors];
  const warnings = [...collected.warnings];

  if (collected.files.length === 0) {
    if (errors.length === 0) {
      errors.push({
        code: INSPECTION_ERROR_CODES.EMPTY_INPUT,
        message: '未选择任何有效文件',
      });
    }
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount: collected.ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  const modality = context.contentType === ContentType.Manga ? 'manga' : 'novel';
  for (const rawFile of collected.files) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 依次魔数校验保持错误顺序确定性
    const magicIssue = await validateInputFileMagic(rawFile, modality);
    if (magicIssue !== null) {
      errors.push(magicIssue);
    }
  }
  if (errors.length > 0) {
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount: collected.ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  if (context.contentType === ContentType.Manga) {
    return inspectMangaInput(
      inspectionId,
      collected.files,
      context,
      errors,
      warnings,
      collected.ignoredSystemFilesCount,
    );
  }

  return inspectNovelInput(
    inspectionId,
    collected.files,
    context,
    errors,
    warnings,
    collected.ignoredSystemFilesCount,
  );
};

/**
 * 创建有状态扁平章节导入器实例，维护最多 20 条最近体检会话（FIFO 淘汰）。
 * 对外暴露 inspect、previewTxtSplit、buildUploadPlan 与 clear，与纯上传引擎完全解耦。
 */
export const createChapterImporter = (): ChapterImporter => {
  const sessions = new Map<string, InspectionSessionData>();

  /** 触发一次新体检并缓存会话快照，超出会话容量上限时淘汰最早一条。 */
  const inspect = async (
    input: UploadInputSource,
    context: InspectionContext,
  ): Promise<InspectionResult> => {
    const inspectionId = uuidv7();
    const { result, session } = await inspectUploadInput(inspectionId, input, context);
    while (sessions.size >= MAX_INSPECTION_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      sessions.delete(oldestKey);
    }
    sessions.set(inspectionId, session);
    return result;
  };

  /** 基于已缓存的单本 TXT 原文按新正则重新生成分章预览，并记住最新有效规则。 */
  const previewTxtSplit = async (
    inspectionId: string,
    pattern: string,
  ): Promise<TxtSplitPreview> => {
    const session = sessions.get(inspectionId);
    if (session?.txtSplitSource === undefined) {
      throw new Error('当前体检会话不支持 TXT 正则分章预览');
    }
    const source = session.txtSplitSource;
    const outcome = splitTxtWithRegex(
      source.fullText,
      source.sourceFileName,
      source.detectedEncoding,
      pattern,
    );
    sessions.set(inspectionId, {
      ...session,
      txtSplitSource: {
        ...source,
        currentPattern: pattern,
      },
    });
    return outcome.preview;
  };

  /**
   * 依据用户勾选、长篇 TXT 分章规则与双格式冲突决策组装确定性 ChapterUploadPlan。
   * 成功构建后立即消费并销毁对应体检会话，防止重复提交同一份临时会话。
   */
  const buildUploadPlan = (inspectionId: string, selection: CommitSelection): ChapterUploadPlan => {
    const session = sessions.get(inspectionId);
    if (session === undefined) {
      throw new Error('体检会话不存在或已提交');
    }
    if (!session.canCommit) {
      throw new Error('当前体检存在阻断错误，无法提交上传');
    }

    const uniqueSelectedIds = [...new Set(selection.selectedItemIds)];
    if (uniqueSelectedIds.length === 0) {
      throw new Error('请至少选择 1 个待上传章节');
    }

    const selectedEntries = uniqueSelectedIds.map((itemId) => {
      const entry = session.items.get(itemId);
      if (entry === undefined) {
        throw new Error(`未找到选中的章节项：${itemId}`);
      }
      return entry;
    });

    if (session.context.replaceChapterId !== undefined && selectedEntries.length !== 1) {
      throw new Error('单章替换模式仅允许提交 1 个章节');
    }

    const chapters: Array<ChapterUploadPlanItem> = [];
    const txtSource = session.txtSplitSource;
    const isLongTxtSplit =
      txtSource !== undefined &&
      selectedEntries.length === 1 &&
      selectedEntries[0]?.item.itemId === txtSource.itemId;

    if (isLongTxtSplit) {
      const effectivePattern = selection.txtSplitRegex ?? txtSource.currentPattern;
      const splitResult = splitTxtWithRegex(
        txtSource.fullText,
        txtSource.sourceFileName,
        txtSource.detectedEncoding,
        effectivePattern,
      );
      if (!splitResult.preview.isValidPattern) {
        throw new Error(`正则分章规则无效：${splitResult.preview.patternError ?? '语法错误'}`);
      }
      if (splitResult.chapters.length === 0) {
        throw new Error('未能从文本中切分出有效章节');
      }
      if (splitResult.chapters.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
        throw new Error(
          `正则切分章节数（${splitResult.chapters.length}）超过单次导入上限（${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT}）`,
        );
      }

      for (const chapter of splitResult.chapters) {
        chapters.push({
          title: chapter.title,
          contentType: ContentType.Novel,
          sortHint: chapter.index,
          totalBytes: TEXT_ENCODER.encode(chapter.text).byteLength,
          sourceReader: createInMemoryTxtChapterReader(chapter.title, chapter.text),
        });
      }
    } else {
      if (selectedEntries.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
        throw new Error(
          `选中章节数超过单次导入上限（最多 ${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT} 章）`,
        );
      }

      for (const entry of selectedEntries) {
        let resolvedReader = entry.reader;
        if (entry.conflictSources !== undefined) {
          const choice =
            selection.conflictResolution?.perConflictId?.[entry.conflictSources.conflictId] ??
            selection.conflictResolution?.global;
          if (choice === undefined) {
            throw new Error(
              `章节「${entry.item.title}」同时存在 .txt 与 .docx，提交前请明确选择保留格式`,
            );
          }
          resolvedReader =
            choice === 'txt' ? entry.conflictSources.txtReader : entry.conflictSources.docxReader;
        }

        chapters.push({
          title: entry.item.title,
          contentType: entry.item.contentType,
          sortHint: entry.item.sortHint,
          totalBytes: entry.item.totalBytes,
          sourceReader: resolvedReader,
        });
      }
    }

    sessions.delete(inspectionId);
    return {
      workId: session.context.workId,
      replaceChapterId: session.context.replaceChapterId,
      sourceBundleName: session.sourceBundleName,
      autoPublish: selection.autoPublish ?? false,
      publishWork: selection.publishWork ?? false,
      chapters,
    };
  };

  /** 清空全部内存体检会话引用，释放大文件句柄与缓存文本。 */
  const clear = (): void => {
    sessions.clear();
  };

  return {
    inspect,
    previewTxtSplit,
    buildUploadPlan,
    clear,
  };
};
