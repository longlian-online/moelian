import { ContentType, isAllowedMangaExt, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { SuggestedWorkMeta } from '@moelian/contracts/common';

import {
  compareChapterTitles,
  compareCjkNatural,
  detectSuspiciousTailPage,
  extractFileStem,
  normalizeUnicodeName,
  parseBundleMeta,
  parseReleaseName,
} from '../core/index.ts';
import type { ParseReleaseNameOptions } from '../core/index.ts';
import { DEFAULT_FALLBACK_TITLE } from '../core/title-cleaner.ts';
import { decodeBytes } from './encoding.ts';
import {
  clampChapterTitle,
  DEFAULT_TXT_SPLIT_REGEX_SOURCE,
  splitTxtWithRegex,
} from './txt-split.ts';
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
  UploadInputSource,
} from './types.ts';
import {
  collectInputFiles,
  createFilesChapterReader,
  createNestedDeflateZipChapterReader,
  createZipEntriesChapterReader,
  detectBlobMagic,
  extractSingleZipEntryBlob,
  indexZipArchive,
  isArchiveExt,
  isNovelSourceExt,
  isUnsupportedArchiveExt,
  isZipContainerMagicExt,
  sliceStoredZipEntryBlob,
  stripSingleWrapperDir,
  validateInputFileMagic,
} from './vfs.ts';
import type {
  IndexedZipEntryMeta,
  InputMagicModality,
  LazyChapterContentReader,
  RawInputFile,
  ZipEntrySelection,
} from './vfs.ts';

interface ConflictSourceReaders {
  readonly conflictId: string;
  readonly txtName: string;
  readonly txtReader: LazyChapterContentReader;
  readonly docxName: string;
  readonly docxReader: LazyChapterContentReader;
}

interface InspectedChapterItem {
  readonly item: InspectionItem;
  readonly reader: LazyChapterContentReader;
  readonly conflictSources?: ConflictSourceReaders;
}

interface TxtSplitSessionSource {
  readonly itemId: string;
  readonly sourceFileName: string;
  readonly detectedEncoding: string;
  readonly fullText: string;
  readonly currentPattern: string;
}

export interface InspectionSessionData {
  readonly inspectionId: string;
  readonly context: InspectionContext;
  readonly paradigm: InputParadigm | null;
  readonly sourceBundleName?: string;
  readonly items: ReadonlyMap<string, InspectedChapterItem>;
  readonly orderedItemIds: ReadonlyArray<string>;
  readonly conflicts: ReadonlyArray<DualFormatConflict>;
  readonly canCommit: boolean;
  readonly txtSplitSource?: TxtSplitSessionSource;
}

export interface InspectInputOutcome {
  readonly result: InspectionResult;
  readonly session: InspectionSessionData;
}

interface ChapterConflictInfo {
  readonly stem: string;
  readonly txtFileName: string;
  readonly txtSize: number;
  readonly txtReader: LazyChapterContentReader;
  readonly docxFileName: string;
  readonly docxSize: number;
  readonly docxReader: LazyChapterContentReader;
}

interface InternalChapterDraft {
  readonly title: string;
  readonly rawSourceName: string;
  readonly contentType: ContentType;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly flaggedTailPageCount: number;
  readonly suggestedMeta?: SuggestedWorkMeta;
  readonly reader: LazyChapterContentReader;
  readonly conflict?: ChapterConflictInfo;
}

interface NovelSourceEntry {
  readonly name: string;
  readonly relativePath: string;
  readonly ext: string;
  readonly size: number;
  readonly reader: LazyChapterContentReader;
}

interface SingleTxtSource {
  readonly name: string;
  readonly readBytes: () => Promise<Uint8Array>;
}

interface DirectoryPartition<TItem> {
  readonly wrapperDir: string | null;
  readonly rootArchives: Array<TItem>;
  readonly rootLoose: Array<TItem>;
  readonly subDirs: Map<string, Array<TItem>>;
}

const partitionDirectoryTree = <TItem extends { readonly ext: string }>(
  items: ReadonlyArray<TItem>,
  getPath: (item: TItem) => string,
  withRelPath: (item: TItem, relPath: string) => TItem,
): DirectoryPartition<TItem> => {
  const stripped = stripSingleWrapperDir(items.map(getPath));
  const rootArchives: Array<TItem> = [];
  const rootLoose: Array<TItem> = [];
  const subDirs = new Map<string, Array<TItem>>();

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const relPath = stripped.strippedPaths[idx];
    if (!item || relPath === undefined) {
      continue;
    }
    const slashIndex = relPath.indexOf('/');
    if (slashIndex === -1) {
      if (isArchiveExt(item.ext)) {
        rootArchives.push(withRelPath(item, relPath));
      } else {
        rootLoose.push(withRelPath(item, relPath));
      }
    } else {
      const dirName = relPath.slice(0, slashIndex);
      const insidePath = relPath.slice(slashIndex + 1);
      const list = subDirs.get(dirName) ?? [];
      list.push(withRelPath(item, insidePath));
      subDirs.set(dirName, list);
    }
  }

  return { wrapperDir: stripped.wrapperDir, rootArchives, rootLoose, subDirs };
};

const toBundleMetaOptions = (bundleName: string | undefined): ParseReleaseNameOptions => {
  if (bundleName === undefined) {
    return {};
  }
  const bundleMeta = parseBundleMeta(bundleName);
  return {
    fallbackGroup: bundleMeta.group,
    fallbackAuthor: bundleMeta.author,
    fallbackWorkTitle: bundleMeta.workTitle,
  };
};

const countTailPages = (names: ReadonlyArray<string>): number => {
  const totalPages = names.length;
  let flagged = 0;
  for (const name of names) {
    if (detectSuspiciousTailPage(name, { totalPages }).flaggedReason !== undefined) {
      flagged += 1;
    }
  }
  return flagged;
};

const sortByNaturalPath = <T extends { readonly relativePath: string }>(
  items: ReadonlyArray<T>,
): Array<T> => [...items].toSorted((a, b) => compareCjkNatural(a.relativePath, b.relativePath));

const createNovelChapterDraft = (
  entry: NovelSourceEntry,
  metaOptions: ParseReleaseNameOptions | undefined,
  titleOverride: string | undefined,
  conflict?: ChapterConflictInfo,
): InternalChapterDraft => {
  const release = parseReleaseName(entry.name, metaOptions);
  return {
    title: clampChapterTitle(titleOverride ?? release.cleanTitle),
    rawSourceName: entry.name,
    contentType: ContentType.Novel,
    fileCount: 1,
    totalBytes: conflict !== undefined ? Math.max(conflict.txtSize, conflict.docxSize) : entry.size,
    flaggedTailPageCount: 0,
    suggestedMeta: release.suggestedMeta,
    reader: entry.reader,
    conflict,
  };
};

const toRawNovelSourceEntries = (files: ReadonlyArray<RawInputFile>): Array<NovelSourceEntry> =>
  files.map((file) => ({
    name: file.name,
    relativePath: file.relativePath,
    ext: file.ext,
    size: file.size,
    reader: createFilesChapterReader([
      { file: file.file, relativePath: file.relativePath, name: file.name },
    ]),
  }));

const buildMangaChapterFromFiles = (
  chapterName: string,
  files: ReadonlyArray<RawInputFile>,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  options?: ParseReleaseNameOptions,
  titleOverride?: string,
): InternalChapterDraft | null => {
  const stripped = stripSingleWrapperDir(files.map((item) => item.relativePath));
  const mappedFiles: Array<{
    readonly file: File;
    readonly relativePath: string;
    readonly name: string;
    readonly ext: string;
    readonly size: number;
  }> = [];

  for (let idx = 0; idx < files.length; idx += 1) {
    const item = files[idx];
    const strippedPath = stripped.strippedPaths[idx];
    if (!item || strippedPath === undefined) {
      continue;
    }
    if (strippedPath.includes('/')) {
      errors.push({
        code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
        message: `章节 ${chapterName} 含超过 1 层的嵌套子目录：${item.relativePath}`,
        path: item.relativePath,
      });
      return null;
    }
    if (!isAllowedMangaExt(item.ext)) {
      errors.push({
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `漫画章节 ${chapterName} 包含不支持的文件：${item.name}`,
        path: item.relativePath,
      });
      return null;
    }
    mappedFiles.push({
      file: item.file,
      relativePath: strippedPath,
      name: item.name,
      ext: item.ext,
      size: item.size,
    });
  }

  if (mappedFiles.length === 0) {
    errors.push({
      code: INSPECTION_ERROR_CODES.EMPTY_CHAPTER,
      message: `章节 ${chapterName} 不含有效图片`,
    });
    return null;
  }

  const sorted = sortByNaturalPath(mappedFiles);
  const totalBytes = sorted.reduce((sum, item) => sum + item.size, 0);
  const flaggedTailPageCount = countTailPages(sorted.map((item) => item.name));
  const release = parseReleaseName(chapterName, options);

  return {
    title: clampChapterTitle(titleOverride ?? release.cleanTitle),
    rawSourceName: chapterName,
    contentType: ContentType.Manga,
    fileCount: sorted.length,
    totalBytes,
    flaggedTailPageCount,
    suggestedMeta: release.suggestedMeta,
    reader: createFilesChapterReader(sorted),
  };
};

const buildNovelDraftsFromEntries = (
  entries: ReadonlyArray<NovelSourceEntry>,
  metaOptions?: ParseReleaseNameOptions,
  titleOverride?: string,
): Array<InternalChapterDraft> => {
  const byStem = new Map<string, Array<NovelSourceEntry>>();
  for (const entry of entries) {
    const stem = normalizeUnicodeName(extractFileStem(entry.name)).trim();
    const key = stem.toLowerCase();
    const group = byStem.get(key) ?? [];
    group.push(entry);
    byStem.set(key, group);
  }

  const drafts: Array<InternalChapterDraft> = [];
  for (const group of byStem.values()) {
    const txtEntry = group.find((entry) => entry.ext === 'txt');
    const docxEntry = group.find((entry) => entry.ext === 'docx');

    if (txtEntry !== undefined && docxEntry !== undefined) {
      const stem = normalizeUnicodeName(extractFileStem(docxEntry.name));
      drafts.push(
        createNovelChapterDraft(docxEntry, metaOptions, titleOverride, {
          stem,
          txtFileName: txtEntry.name,
          txtSize: txtEntry.size,
          txtReader: txtEntry.reader,
          docxFileName: docxEntry.name,
          docxSize: docxEntry.size,
          docxReader: docxEntry.reader,
        }),
      );
      for (const other of group) {
        if (other !== txtEntry && other !== docxEntry) {
          drafts.push(createNovelChapterDraft(other, metaOptions, titleOverride));
        }
      }
      continue;
    }

    for (const entry of group) {
      drafts.push(createNovelChapterDraft(entry, metaOptions, titleOverride));
    }
  }

  return drafts;
};

const buildChapterFromZipEntries = (
  chapterName: string,
  entries: ReadonlyArray<IndexedZipEntryMeta>,
  createReader: (selections: ReadonlyArray<ZipEntrySelection>) => LazyChapterContentReader,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  allowedContentType: ContentType | 'auto',
  metaOptions?: ParseReleaseNameOptions,
  titleOverride?: string,
): Array<InternalChapterDraft> => {
  if (entries.length === 0) {
    errors.push({
      code: INSPECTION_ERROR_CODES.EMPTY_CHAPTER,
      message: `压缩包 ${chapterName} 内没有有效文件`,
    });
    return [];
  }

  const stripped = stripSingleWrapperDir(entries.map((entry) => entry.normalizedPath));
  const flattened: Array<{ readonly entry: IndexedZipEntryMeta; readonly relPath: string }> = [];

  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx];
    const relPath = stripped.strippedPaths[idx];
    if (!entry || relPath === undefined) {
      continue;
    }
    if (relPath.includes('/')) {
      errors.push({
        code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
        message: `章节 ${chapterName} 内部包含多层子目录结构：${entry.normalizedPath}`,
        path: entry.normalizedPath,
      });
      return [];
    }
    flattened.push({ entry, relPath });
  }

  const allManga = flattened.every((item) => isAllowedMangaExt(item.entry.ext));
  const allNovel = flattened.every((item) => isNovelSourceExt(item.entry.ext));

  if (allowedContentType === ContentType.Manga || (allowedContentType === 'auto' && allManga)) {
    if (!allManga) {
      const invalid = flattened.find((item) => !isAllowedMangaExt(item.entry.ext));
      errors.push({
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `漫画章节 ${chapterName} 包含不支持的文件：${invalid?.entry.name ?? ''}`,
        path: invalid?.entry.normalizedPath,
      });
      return [];
    }
    const sorted = [...flattened].toSorted((a, b) => compareCjkNatural(a.relPath, b.relPath));
    const selections: Array<ZipEntrySelection> = sorted.map((item) => ({
      rawPath: item.entry.rawPath,
      name: item.entry.name,
      relativePath: item.relPath,
      size: item.entry.uncompressedSize,
    }));
    const release = parseReleaseName(chapterName, metaOptions);
    return [
      {
        title: clampChapterTitle(titleOverride ?? release.cleanTitle),
        rawSourceName: chapterName,
        contentType: ContentType.Manga,
        fileCount: selections.length,
        totalBytes: selections.reduce((sum, item) => sum + item.size, 0),
        flaggedTailPageCount: countTailPages(selections.map((item) => item.name)),
        suggestedMeta: release.suggestedMeta,
        reader: createReader(selections),
      },
    ];
  }

  if (allowedContentType === ContentType.Novel || allNovel) {
    if (!allNovel) {
      const invalid = flattened.find((item) => !isNovelSourceExt(item.entry.ext));
      errors.push({
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `小说章节 ${chapterName} 包含不支持的文件：${invalid?.entry.name ?? ''}`,
        path: invalid?.entry.normalizedPath,
      });
      return [];
    }
    const novelEntries: Array<NovelSourceEntry> = flattened.map((item) => ({
      name: item.entry.name,
      relativePath: item.relPath,
      ext: item.entry.ext,
      size: item.entry.uncompressedSize,
      reader: createReader([
        {
          rawPath: item.entry.rawPath,
          name: item.entry.name,
          relativePath: item.relPath,
          size: item.entry.uncompressedSize,
        },
      ]),
    }));
    return buildNovelDraftsFromEntries(novelEntries, metaOptions, titleOverride);
  }

  errors.push({
    code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
    message: `章节 ${chapterName} 混合或包含不受支持的文件格式`,
  });
  return [];
};

const inspectFlatNovelEntries = <
  TSource extends {
    readonly name: string;
    readonly ext: string;
    readonly size: number;
    readonly originalPath: string;
  },
>(
  items: ReadonlyArray<TSource>,
  options: {
    readonly nestedErrorPrefix: string;
    readonly isReplace: boolean;
    readonly replaceTitle?: string;
    readonly createReader: (item: TSource, relPath: string) => LazyChapterContentReader;
    readonly createSingleTxtReader: (
      item: TSource,
      entry: NovelSourceEntry,
    ) => () => Promise<Uint8Array>;
  },
  errors: Array<InspectionIssue<InspectionErrorCode>>,
): {
  readonly drafts: Array<InternalChapterDraft>;
  readonly wrapperDir: string | null;
  readonly singleTxtFile?: SingleTxtSource;
} => {
  const stripped = stripSingleWrapperDir(items.map((item) => item.originalPath));
  const novelEntries: Array<NovelSourceEntry> = [];
  let firstSourceItem: TSource | undefined;

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const relPath = stripped.strippedPaths[idx];
    if (!item || relPath === undefined) {
      continue;
    }
    if (relPath.includes('/')) {
      errors.push({
        code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
        message: `${options.nestedErrorPrefix}：${item.originalPath}`,
        path: item.originalPath,
      });
      return { drafts: [], wrapperDir: stripped.wrapperDir };
    }
    if (!isNovelSourceExt(item.ext)) {
      errors.push({
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `小说仅支持 .txt / .docx / .epub 格式：${item.name}`,
        path: item.originalPath,
      });
      return { drafts: [], wrapperDir: stripped.wrapperDir };
    }
    firstSourceItem ??= item;
    novelEntries.push({
      name: item.name,
      relativePath: relPath,
      ext: item.ext,
      size: item.size,
      reader: options.createReader(item, relPath),
    });
  }

  if (options.isReplace && novelEntries.length > 1) {
    errors.push({
      code: INSPECTION_ERROR_CODES.REPLACE_REQUIRES_SINGLE_CHAPTER,
      message: '小说单章替换模式仅允许上传单个文档',
    });
    return { drafts: [], wrapperDir: stripped.wrapperDir };
  }

  const drafts = buildNovelDraftsFromEntries(
    novelEntries,
    undefined,
    options.isReplace ? options.replaceTitle : undefined,
  );
  const singleEntry =
    !options.isReplace && novelEntries.length === 1 && novelEntries[0]?.ext === 'txt'
      ? novelEntries[0]
      : undefined;

  return {
    drafts,
    wrapperDir: stripped.wrapperDir,
    singleTxtFile:
      singleEntry !== undefined && firstSourceItem !== undefined
        ? {
            name: singleEntry.name,
            readBytes: options.createSingleTxtReader(firstSourceItem, singleEntry),
          }
        : undefined,
  };
};

const inspectInnerZipEntry = async (
  outerBlob: Blob,
  innerEntry: IndexedZipEntryMeta,
  allowedContentType: ContentType | 'auto',
  metaOptions: ParseReleaseNameOptions | undefined,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
): Promise<{ readonly drafts: Array<InternalChapterDraft>; readonly ignoredCount: number }> => {
  const zeroCopyBlob = await sliceStoredZipEntryBlob(outerBlob, innerEntry);
  let innerBlob: Blob;
  let isStoredZeroCopy = false;

  if (zeroCopyBlob !== null) {
    innerBlob = zeroCopyBlob;
    isStoredZeroCopy = true;
  } else {
    try {
      innerBlob = await extractSingleZipEntryBlob(outerBlob, innerEntry.rawPath);
    } catch (error: unknown) {
      errors.push({
        code: INSPECTION_ERROR_CODES.INVALID_ARCHIVE,
        message: error instanceof Error ? error.message : `无法读取子压缩包：${innerEntry.name}`,
        path: innerEntry.normalizedPath,
      });
      return { drafts: [], ignoredCount: 0 };
    }
  }

  const magic = await detectBlobMagic(innerBlob);
  if (magic !== null && isUnsupportedArchiveExt(magic.ext)) {
    errors.push({
      code: INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
      message: `子压缩包 ${innerEntry.name} 实际为不受支持的格式（.${magic.ext}）`,
      path: innerEntry.normalizedPath,
    });
    return { drafts: [], ignoredCount: 0 };
  }
  if (magic === null || !isZipContainerMagicExt(magic.ext)) {
    errors.push({
      code: INSPECTION_ERROR_CODES.INVALID_ARCHIVE,
      message: `子压缩包 ${innerEntry.name} 不是有效的 ZIP 归档`,
      path: innerEntry.normalizedPath,
    });
    return { drafts: [], ignoredCount: 0 };
  }

  const indexed = await indexZipArchive(innerBlob, UPLOAD_LIMITS.MAX_ARCHIVE_NESTING_DEPTH);
  warnings.push(...indexed.warnings);
  errors.push(...indexed.errors);
  if (indexed.errors.length > 0) {
    return { drafts: [], ignoredCount: indexed.ignoredSystemFilesCount };
  }

  const createReader = (selections: ReadonlyArray<ZipEntrySelection>): LazyChapterContentReader =>
    isStoredZeroCopy
      ? createZipEntriesChapterReader(innerBlob, selections)
      : createNestedDeflateZipChapterReader(outerBlob, innerEntry.rawPath, selections);

  const drafts = buildChapterFromZipEntries(
    innerEntry.name,
    indexed.entries,
    createReader,
    errors,
    allowedContentType,
    metaOptions,
  );
  return { drafts, ignoredCount: indexed.ignoredSystemFilesCount };
};

const inspectOuterZipBundle = async (
  archiveFile: RawInputFile,
  allowedContentType: ContentType | 'auto',
  allowMultiChapter: boolean,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
  titleOverride?: string,
): Promise<{
  readonly drafts: Array<InternalChapterDraft>;
  readonly ignoredCount: number;
  readonly isMultiChapterStructure: boolean;
}> => {
  const indexed = await indexZipArchive(archiveFile.file, 1);
  warnings.push(...indexed.warnings);
  errors.push(...indexed.errors);
  let ignoredCount = indexed.ignoredSystemFilesCount;
  if (indexed.errors.length > 0 || indexed.entries.length === 0) {
    if (indexed.errors.length === 0) {
      errors.push({
        code: INSPECTION_ERROR_CODES.EMPTY_CHAPTER,
        message: `压缩包 ${archiveFile.name} 内没有有效文件`,
      });
    }
    return { drafts: [], ignoredCount, isMultiChapterStructure: false };
  }

  const metaOptions = toBundleMetaOptions(archiveFile.name);
  const partition = partitionDirectoryTree(
    indexed.entries,
    (entry) => entry.normalizedPath,
    (entry, relPath) => ({ ...entry, normalizedPath: relPath }),
  );
  const { rootArchives, rootLoose: rootNonArchives, subDirs } = partition;

  if (subDirs.size === 0 && rootArchives.length === 0 && rootNonArchives.length > 0) {
    const allNovel = rootNonArchives.every((entry) => isNovelSourceExt(entry.ext));
    const allManga = rootNonArchives.every((entry) => isAllowedMangaExt(entry.ext));
    if (allNovel && (allowedContentType === ContentType.Novel || allowedContentType === 'auto')) {
      const drafts = buildChapterFromZipEntries(
        archiveFile.name,
        rootNonArchives,
        (selections) => createZipEntriesChapterReader(archiveFile.file, selections),
        errors,
        ContentType.Novel,
        metaOptions,
        titleOverride,
      );
      return {
        drafts,
        ignoredCount,
        isMultiChapterStructure: drafts.length > 1 || rootNonArchives.length > 1,
      };
    }
    if (allManga && (allowedContentType === ContentType.Manga || allowedContentType === 'auto')) {
      const drafts = buildChapterFromZipEntries(
        archiveFile.name,
        rootNonArchives,
        (selections) => createZipEntriesChapterReader(archiveFile.file, selections),
        errors,
        ContentType.Manga,
        metaOptions,
        titleOverride,
      );
      return { drafts, ignoredCount, isMultiChapterStructure: false };
    }
    errors.push({
      code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
      message: `压缩包 ${archiveFile.name} 包含不符合当前类型的文件`,
    });
    return { drafts: [], ignoredCount, isMultiChapterStructure: false };
  }

  if (rootNonArchives.length > 0 && (subDirs.size > 0 || rootArchives.length > 0)) {
    errors.push({
      code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      message: `压缩包 ${archiveFile.name} 内同时混放散文件与子目录或子压缩包`,
    });
    return { drafts: [], ignoredCount, isMultiChapterStructure: true };
  }

  if (!allowMultiChapter) {
    errors.push({
      code: INSPECTION_ERROR_CODES.REPLACE_REQUIRES_SINGLE_CHAPTER,
      message: '单章替换模式仅允许上传单个章节，请勿拖入多话合集包',
    });
    return { drafts: [], ignoredCount, isMultiChapterStructure: true };
  }

  const drafts: Array<InternalChapterDraft> = [];

  for (const innerZip of rootArchives) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序单槽索引内层子包，确保 DEFLATE 子包用完即释内存
    const innerOutcome = await inspectInnerZipEntry(
      archiveFile.file,
      innerZip,
      allowedContentType,
      metaOptions,
      errors,
      warnings,
    );
    ignoredCount += innerOutcome.ignoredCount;
    drafts.push(...innerOutcome.drafts);
  }

  for (const [dirName, entries] of subDirs.entries()) {
    const subDrafts = buildChapterFromZipEntries(
      dirName,
      entries,
      (selections) => createZipEntriesChapterReader(archiveFile.file, selections),
      errors,
      allowedContentType,
      metaOptions,
    );
    drafts.push(...subDrafts);
  }

  return { drafts, ignoredCount, isMultiChapterStructure: true };
};

const inspectChapterArchives = async (
  archives: ReadonlyArray<RawInputFile>,
  allowedContentType: ContentType | 'auto',
  metaOptions: ParseReleaseNameOptions | undefined,
  titleOverride: string | undefined,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
): Promise<{ readonly drafts: Array<InternalChapterDraft>; readonly ignoredCount: number }> => {
  const drafts: Array<InternalChapterDraft> = [];
  let ignoredCount = 0;

  for (const archive of archives) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序索引各章节压缩包控制峰值内存
    const indexed = await indexZipArchive(archive.file, UPLOAD_LIMITS.MAX_ARCHIVE_NESTING_DEPTH);
    warnings.push(...indexed.warnings);
    errors.push(...indexed.errors);
    ignoredCount += indexed.ignoredSystemFilesCount;
    if (indexed.errors.length === 0) {
      drafts.push(
        ...buildChapterFromZipEntries(
          archive.name,
          indexed.entries,
          (selections) => createZipEntriesChapterReader(archive.file, selections),
          errors,
          allowedContentType,
          metaOptions,
          titleOverride,
        ),
      );
    }
  }

  return { drafts, ignoredCount };
};

const resolveInboxParadigm = (
  drafts: ReadonlyArray<InternalChapterDraft>,
  options: { readonly isMultiArchiveOrMixedBundle: boolean },
): InputParadigm => {
  if (options.isMultiArchiveOrMixedBundle) {
    return 'A_BUNDLE';
  }
  if (drafts.length > 0 && drafts.every((draft) => draft.contentType === ContentType.Novel)) {
    return 'D_NOVEL';
  }
  if (drafts.length === 1 && drafts[0]?.contentType === ContentType.Manga) {
    return 'C_MANGA_SINGLE';
  }
  if (drafts.length > 1 && drafts.every((draft) => draft.contentType === ContentType.Manga)) {
    return 'B_MANGA_MULTI';
  }
  return 'A_BUNDLE';
};

const inspectInboxMode = async (
  files: ReadonlyArray<RawInputFile>,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
): Promise<{
  readonly paradigm: InputParadigm;
  readonly drafts: Array<InternalChapterDraft>;
  readonly ignoredCount: number;
  readonly sourceBundleName?: string;
}> => {
  if (files.length === 1 && files[0] !== undefined && isArchiveExt(files[0].ext)) {
    const outerArchive = files[0];
    const outcome = await inspectOuterZipBundle(outerArchive, 'auto', true, errors, warnings);
    return {
      paradigm: resolveInboxParadigm(outcome.drafts, {
        isMultiArchiveOrMixedBundle: outcome.isMultiChapterStructure,
      }),
      drafts: outcome.drafts,
      ignoredCount: outcome.ignoredCount,
      sourceBundleName: outerArchive.name,
    };
  }

  const partition = partitionDirectoryTree(
    files,
    (file) => file.relativePath,
    (file, relPath) => ({ ...file, relativePath: relPath }),
  );
  const sourceBundleName = partition.wrapperDir ?? undefined;
  const metaOptions = toBundleMetaOptions(sourceBundleName);
  const { rootArchives, rootLoose: rootLooseFiles, subDirs } = partition;

  if (rootLooseFiles.length > 0 && (rootArchives.length > 0 || subDirs.size > 0)) {
    errors.push({
      code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      message: '合集目录同时混放了散文件与子目录或子压缩包',
    });
    return { paradigm: 'A_BUNDLE', drafts: [], ignoredCount: 0, sourceBundleName };
  }

  if (rootArchives.length === 0 && subDirs.size === 0) {
    if (rootLooseFiles.length > 0 && rootLooseFiles.every((file) => isNovelSourceExt(file.ext))) {
      return {
        paradigm: 'D_NOVEL',
        drafts: buildNovelDraftsFromEntries(toRawNovelSourceEntries(rootLooseFiles), metaOptions),
        ignoredCount: 0,
        sourceBundleName,
      };
    }

    if (partition.wrapperDir !== null && rootLooseFiles.length > 0) {
      if (rootLooseFiles.some((file) => isAllowedMangaExt(file.ext))) {
        const draft = buildMangaChapterFromFiles(
          partition.wrapperDir,
          rootLooseFiles,
          errors,
          metaOptions,
        );
        return {
          paradigm: 'C_MANGA_SINGLE',
          drafts: draft !== null ? [draft] : [],
          ignoredCount: 0,
          sourceBundleName,
        };
      }
    }

    if (
      partition.wrapperDir === null &&
      rootLooseFiles.length > 0 &&
      rootLooseFiles.every((file) => isAllowedMangaExt(file.ext))
    ) {
      errors.push({
        code: INSPECTION_ERROR_CODES.INVALID_PARADIGM_INPUT,
        message: '收稿台暂不支持直接上传裸散图，请放入章节文件夹后上传，或进入漫画理图台原地补页',
      });
      return { paradigm: 'C_MANGA_SINGLE', drafts: [], ignoredCount: 0, sourceBundleName };
    }

    errors.push({
      code: INSPECTION_ERROR_CODES.INVALID_PARADIGM_INPUT,
      message: '收稿台仅支持合集/单话压缩包、单话或多话漫画目录，以及小说文档（.txt/.docx/.epub）',
    });
    return { paradigm: 'A_BUNDLE', drafts: [], ignoredCount: 0, sourceBundleName };
  }

  const archiveOutcome = await inspectChapterArchives(
    rootArchives,
    'auto',
    metaOptions,
    undefined,
    errors,
    warnings,
  );
  const drafts: Array<InternalChapterDraft> = [...archiveOutcome.drafts];

  for (const [dirName, group] of subDirs.entries()) {
    if (group.every((item) => isNovelSourceExt(item.ext))) {
      drafts.push(...buildNovelDraftsFromEntries(toRawNovelSourceEntries(group), metaOptions));
    } else {
      const draft = buildMangaChapterFromFiles(dirName, group, errors, metaOptions);
      if (draft !== null) {
        drafts.push(draft);
      }
    }
  }

  return {
    paradigm: resolveInboxParadigm(drafts, {
      isMultiArchiveOrMixedBundle: rootArchives.length > 0,
    }),
    drafts,
    ignoredCount: archiveOutcome.ignoredCount,
    sourceBundleName,
  };
};

const inspectWorkMangaMode = async (
  files: ReadonlyArray<RawInputFile>,
  replaceChapterId: number | undefined,
  replaceChapterTitle: string | undefined,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
): Promise<{
  readonly paradigm: 'B_MANGA_MULTI' | 'C_MANGA_SINGLE';
  readonly drafts: Array<InternalChapterDraft>;
  readonly ignoredCount: number;
  readonly sourceBundleName?: string;
}> => {
  const isReplace = replaceChapterId !== undefined;
  const effectiveReplaceTitle = isReplace ? replaceChapterTitle : undefined;

  if (files.length === 1 && files[0] !== undefined && isArchiveExt(files[0].ext)) {
    const archive = files[0];
    const outcome = await inspectOuterZipBundle(
      archive,
      ContentType.Manga,
      !isReplace,
      errors,
      warnings,
      effectiveReplaceTitle,
    );
    return {
      paradigm: outcome.isMultiChapterStructure ? 'B_MANGA_MULTI' : 'C_MANGA_SINGLE',
      drafts: outcome.drafts,
      ignoredCount: outcome.ignoredCount,
      sourceBundleName: archive.name,
    };
  }

  const partition = partitionDirectoryTree(
    files,
    (file) => file.relativePath,
    (file, relPath) => ({ ...file, relativePath: relPath }),
  );
  const { rootArchives, rootLoose: rootImages, subDirs } = partition;

  if (rootImages.length > 0 && (rootArchives.length > 0 || subDirs.size > 0)) {
    errors.push({
      code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      message: '同一目录不能同时混放散图、子文件夹或压缩包',
    });
    return { paradigm: 'B_MANGA_MULTI', drafts: [], ignoredCount: 0 };
  }

  if (rootArchives.length > 0 && subDirs.size > 0) {
    errors.push({
      code: INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      message: '请勿同时混放压缩包与章节子文件夹',
    });
    return { paradigm: 'B_MANGA_MULTI', drafts: [], ignoredCount: 0 };
  }

  if (rootImages.length > 0) {
    const chapterName =
      effectiveReplaceTitle ??
      partition.wrapperDir ??
      extractFileStem(rootImages[0]?.name ?? DEFAULT_FALLBACK_TITLE);
    const draft = buildMangaChapterFromFiles(
      chapterName,
      rootImages,
      errors,
      undefined,
      effectiveReplaceTitle,
    );
    return {
      paradigm: 'C_MANGA_SINGLE',
      drafts: draft !== null ? [draft] : [],
      ignoredCount: 0,
      sourceBundleName: partition.wrapperDir ?? undefined,
    };
  }

  if (rootArchives.length > 0) {
    if (isReplace && rootArchives.length > 1) {
      errors.push({
        code: INSPECTION_ERROR_CODES.REPLACE_REQUIRES_SINGLE_CHAPTER,
        message: '单话替换模式仅支持上传 1 个章节压缩包',
      });
      return { paradigm: 'C_MANGA_SINGLE', drafts: [], ignoredCount: 0 };
    }
    const outcome = await inspectChapterArchives(
      rootArchives,
      ContentType.Manga,
      undefined,
      effectiveReplaceTitle,
      errors,
      warnings,
    );
    return {
      paradigm: rootArchives.length === 1 && isReplace ? 'C_MANGA_SINGLE' : 'B_MANGA_MULTI',
      drafts: outcome.drafts,
      ignoredCount: outcome.ignoredCount,
      sourceBundleName: partition.wrapperDir ?? undefined,
    };
  }

  if (isReplace && subDirs.size > 1) {
    errors.push({
      code: INSPECTION_ERROR_CODES.REPLACE_REQUIRES_SINGLE_CHAPTER,
      message: '单话替换模式仅允许上传单个章节目录',
    });
    return { paradigm: 'C_MANGA_SINGLE', drafts: [], ignoredCount: 0 };
  }

  const drafts: Array<InternalChapterDraft> = [];
  for (const [dirName, group] of subDirs.entries()) {
    const draft = buildMangaChapterFromFiles(
      dirName,
      group,
      errors,
      undefined,
      effectiveReplaceTitle,
    );
    if (draft !== null) {
      drafts.push(draft);
    }
  }

  return {
    paradigm: isReplace ? 'C_MANGA_SINGLE' : 'B_MANGA_MULTI',
    drafts,
    ignoredCount: 0,
    sourceBundleName: partition.wrapperDir ?? undefined,
  };
};

const inspectWorkNovelMode = async (
  files: ReadonlyArray<RawInputFile>,
  replaceChapterId: number | undefined,
  replaceChapterTitle: string | undefined,
  errors: Array<InspectionIssue<InspectionErrorCode>>,
  warnings: Array<InspectionIssue<InspectionWarningCode>>,
): Promise<{
  readonly drafts: Array<InternalChapterDraft>;
  readonly ignoredCount: number;
  readonly sourceBundleName?: string;
  readonly singleTxtFile?: SingleTxtSource;
}> => {
  const isReplace = replaceChapterId !== undefined;
  const effectiveReplaceTitle = isReplace ? replaceChapterTitle : undefined;

  if (files.length === 1 && files[0] !== undefined && isArchiveExt(files[0].ext)) {
    const archive = files[0];
    const indexed = await indexZipArchive(archive.file, UPLOAD_LIMITS.MAX_ARCHIVE_NESTING_DEPTH);
    warnings.push(...indexed.warnings);
    errors.push(...indexed.errors);
    if (indexed.errors.length > 0) {
      return {
        drafts: [],
        ignoredCount: indexed.ignoredSystemFilesCount,
        sourceBundleName: archive.name,
      };
    }

    const zipItems = indexed.entries.map((entry) => ({
      entry,
      name: entry.name,
      ext: entry.ext,
      size: entry.uncompressedSize,
      originalPath: entry.normalizedPath,
    }));
    const outcome = inspectFlatNovelEntries(
      zipItems,
      {
        nestedErrorPrefix: '小说压缩包包含多层嵌套子目录',
        isReplace,
        replaceTitle: effectiveReplaceTitle,
        createReader: (item, relPath) =>
          createZipEntriesChapterReader(archive.file, [
            {
              rawPath: item.entry.rawPath,
              name: item.name,
              relativePath: relPath,
              size: item.size,
            },
          ]),
        createSingleTxtReader: (_item, entry) => async () => {
          const session = await entry.reader.open();
          try {
            const first = session.entries[0];
            return first ? await first.readBytes() : new Uint8Array();
          } finally {
            await session.close();
          }
        },
      },
      errors,
    );
    return {
      drafts: outcome.drafts,
      ignoredCount: indexed.ignoredSystemFilesCount,
      sourceBundleName: archive.name,
      singleTxtFile: outcome.singleTxtFile,
    };
  }

  const rawItems = files.map((file) => ({
    file,
    name: file.name,
    ext: file.ext,
    size: file.size,
    originalPath: file.relativePath,
  }));
  const outcome = inspectFlatNovelEntries(
    rawItems,
    {
      nestedErrorPrefix: '小说目录包含超过 1 层的嵌套子目录',
      isReplace,
      replaceTitle: effectiveReplaceTitle,
      createReader: (item, relPath) =>
        createFilesChapterReader([
          { file: item.file.file, relativePath: relPath, name: item.name },
        ]),
      createSingleTxtReader: (item) => async () =>
        new Uint8Array(await item.file.file.arrayBuffer()),
    },
    errors,
  );
  return {
    drafts: outcome.drafts,
    ignoredCount: 0,
    sourceBundleName: outcome.wrapperDir ?? undefined,
    singleTxtFile: outcome.singleTxtFile,
  };
};

const resolveMagicModality = (context: InspectionContext): InputMagicModality => {
  if (context.mode === 'inbox') {
    return 'any';
  }
  return context.contentType === ContentType.Manga ? 'manga' : 'novel';
};

export const inspectUploadInput = async (
  inspectionId: string,
  input: UploadInputSource,
  context: InspectionContext,
): Promise<InspectInputOutcome> => {
  const collected = await collectInputFiles(input);
  const errors: Array<InspectionIssue<InspectionErrorCode>> = [...collected.errors];
  const warnings: Array<InspectionIssue<InspectionWarningCode>> = [...collected.warnings];
  let ignoredSystemFilesCount = collected.ignoredSystemFilesCount;

  if (collected.files.length === 0 && errors.length === 0) {
    errors.push({
      code: INSPECTION_ERROR_CODES.EMPTY_INPUT,
      message: '未检测到可上传的有效文件',
    });
  }

  const modality = resolveMagicModality(context);
  const magicResults = await Promise.all(
    collected.files.map((file) => validateInputFileMagic(file, modality)),
  );
  for (const magicError of magicResults) {
    if (magicError !== null) {
      errors.push(magicError);
    }
  }

  let paradigm: InputParadigm | null = null;
  let sourceBundleName: string | undefined;
  let drafts: Array<InternalChapterDraft> = [];
  let singleTxtFile: SingleTxtSource | undefined;

  if (errors.length === 0) {
    if (context.mode === 'inbox') {
      const outcome = await inspectInboxMode(collected.files, errors, warnings);
      paradigm = outcome.paradigm;
      drafts = outcome.drafts;
      ignoredSystemFilesCount += outcome.ignoredCount;
      sourceBundleName = outcome.sourceBundleName;
    } else if (context.contentType === ContentType.Manga) {
      const outcome = await inspectWorkMangaMode(
        collected.files,
        context.replaceChapterId,
        context.replaceChapterTitle,
        errors,
        warnings,
      );
      paradigm = outcome.paradigm;
      drafts = outcome.drafts;
      ignoredSystemFilesCount += outcome.ignoredCount;
      sourceBundleName = outcome.sourceBundleName;
    } else {
      paradigm = 'D_NOVEL';
      const outcome = await inspectWorkNovelMode(
        collected.files,
        context.replaceChapterId,
        context.replaceChapterTitle,
        errors,
        warnings,
      );
      drafts = outcome.drafts;
      ignoredSystemFilesCount += outcome.ignoredCount;
      sourceBundleName = outcome.sourceBundleName;
      singleTxtFile = outcome.singleTxtFile;
    }
  }

  const sortedDrafts = [...drafts].toSorted((a, b) => compareChapterTitles(a.title, b.title));

  if (errors.length === 0 && sortedDrafts.length === 0) {
    errors.push({
      code: INSPECTION_ERROR_CODES.EMPTY_INPUT,
      message: '未识别到可上传的章节内容',
    });
  }
  if (sortedDrafts.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
    errors.push({
      code: INSPECTION_ERROR_CODES.TOO_MANY_CHAPTERS,
      message: `单次导入章节数超过上限（最多 ${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT} 章）`,
    });
  }

  const items: Array<InspectionItem> = [];
  const itemMap = new Map<string, InspectedChapterItem>();
  const orderedItemIds: Array<string> = [];
  const conflicts: Array<DualFormatConflict> = [];
  let totalFiles = 0;
  let totalBytes = 0;
  let flaggedTailPageCount = 0;

  for (let index = 0; index < sortedDrafts.length; index += 1) {
    const draft = sortedDrafts[index];
    if (!draft) {
      continue;
    }
    if (draft.fileCount <= 0) {
      errors.push({
        code: INSPECTION_ERROR_CODES.EMPTY_CHAPTER,
        message: `章节 ${draft.title} 不包含有效文件`,
      });
    } else if (draft.fileCount > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
      errors.push({
        code: INSPECTION_ERROR_CODES.TOO_MANY_FILES_IN_CHAPTER,
        message: `章节 ${draft.title} 文件数超过上限（最多 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 个）`,
      });
    }

    const itemId = `item_${index + 1}`;
    let conflictId: string | undefined;
    let conflictSources: ConflictSourceReaders | undefined;

    if (draft.conflict !== undefined) {
      conflictId = `conflict_${conflicts.length + 1}`;
      conflicts.push({
        conflictId,
        itemId,
        stem: draft.conflict.stem,
        title: draft.title,
        txtFileName: draft.conflict.txtFileName,
        txtSize: draft.conflict.txtSize,
        docxFileName: draft.conflict.docxFileName,
        docxSize: draft.conflict.docxSize,
      });
      conflictSources = {
        conflictId,
        txtName: draft.conflict.txtFileName,
        txtReader: draft.conflict.txtReader,
        docxName: draft.conflict.docxFileName,
        docxReader: draft.conflict.docxReader,
      };
      warnings.push({
        code: INSPECTION_WARNING_CODES.DUAL_FORMAT_CONFLICT,
        message: `章节「${draft.title}」同时存在 .txt 与 .docx，提交前请明确选择保留格式`,
      });
    }

    const inspectionItem: InspectionItem = {
      itemId,
      title: draft.title,
      rawSourceName: draft.rawSourceName,
      contentType: draft.contentType,
      fileCount: draft.fileCount,
      totalBytes: draft.totalBytes,
      sortHint: index,
      flaggedTailPageCount: draft.flaggedTailPageCount,
      suggestedMeta: draft.suggestedMeta,
      conflictId,
      selectedByDefault: true,
    };

    items.push(inspectionItem);
    orderedItemIds.push(itemId);
    itemMap.set(itemId, {
      item: inspectionItem,
      reader: draft.reader,
      conflictSources,
    });

    totalFiles += draft.fileCount;
    totalBytes += draft.totalBytes;
    flaggedTailPageCount += draft.flaggedTailPageCount;
  }

  if (flaggedTailPageCount > 0) {
    warnings.push({
      code: INSPECTION_WARNING_CODES.TAIL_PAGE_FLAGGED,
      message: `检测到 ${flaggedTailPageCount} 页疑似汉化组招募/推广尾页，已保留并标记供云端整理台一键剔除`,
    });
  }

  let txtSplitPreview: TxtSplitPreview | null = null;
  let txtSplitSource: TxtSplitSessionSource | undefined;

  if (
    errors.length === 0 &&
    singleTxtFile !== undefined &&
    items.length === 1 &&
    items[0] !== undefined
  ) {
    const rawBytes = await singleTxtFile.readBytes();
    const decoded = decodeBytes(rawBytes);
    const splitOutcome = splitTxtWithRegex(
      decoded.text,
      singleTxtFile.name,
      decoded.encoding,
      DEFAULT_TXT_SPLIT_REGEX_SOURCE,
    );
    txtSplitPreview = splitOutcome.preview;
    txtSplitSource = {
      itemId: items[0].itemId,
      sourceFileName: singleTxtFile.name,
      detectedEncoding: decoded.encoding,
      fullText: decoded.text,
      currentPattern: DEFAULT_TXT_SPLIT_REGEX_SOURCE,
    };
  }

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
    flaggedTailPageCount,
    totalFiles,
    totalBytes,
    canCommit,
  };

  const session: InspectionSessionData = {
    inspectionId,
    context,
    paradigm,
    sourceBundleName,
    items: itemMap,
    orderedItemIds,
    conflicts,
    canCommit,
    txtSplitSource,
  };

  return { result, session };
};
