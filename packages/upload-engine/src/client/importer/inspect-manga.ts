import {
  ContentType,
  extractFileStem,
  isAllowedMangaExt,
  isArchiveExt,
} from '@moelian/contracts/common';

import { compareNatural, DEFAULT_FALLBACK_TITLE } from '../../core/file-names.ts';
import {
  indexSingleLevelZipArchive,
  stripSingleWrapperDir,
  toZipEntrySelection,
} from './input-collector.ts';
import { finalizeInspection } from './inspection-session.ts';
import type {
  InspectInputOutcome,
  InspectModalityInput,
  InternalChapterDraft,
} from './inspection-session.ts';
import { createFilesChapterReader, createZipEntriesChapterReader } from './lazy-readers.ts';
import { INSPECTION_ERROR_CODES } from './types.ts';
import type { InputParadigm } from './types.ts';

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

export const inspectMangaInput = async (
  input: InspectModalityInput,
): Promise<InspectInputOutcome> => {
  const { inspectionId, files, context, errors, warnings } = input;
  let ignoredSystemFilesCount = input.initialIgnored;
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
            sortedEntries.map(toZipEntrySelection),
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
              entries.map(toZipEntrySelection),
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
