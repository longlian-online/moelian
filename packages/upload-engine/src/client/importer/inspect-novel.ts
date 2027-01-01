import {
  ContentType,
  extractFileStem,
  isArchiveExt,
  isNovelSourceExt,
} from '@moelian/contracts/common';

import { compareNatural } from '../../core/file-names.ts';
import { decodeBytes } from '../shared/encoding.ts';
import type { LazyChapterContentReader } from '../types.ts';
import { indexSingleLevelZipArchive, toZipEntrySelection } from './input-collector.ts';
import type {
  InspectInputOutcome,
  InspectModalityInput,
  InternalChapterDraft,
} from './inspection-session.ts';
import { finalizeInspection } from './inspection-session.ts';
import { createFilesChapterReader, createZipEntriesChapterReader } from './lazy-readers.ts';
import { DEFAULT_TXT_SPLIT_REGEX_SOURCE, splitTxtWithRegex } from './txt-split.ts';
import { INSPECTION_ERROR_CODES } from './types.ts';

interface NovelSourceEntry {
  name: string;
  relativePath: string;
  ext: 'txt' | 'docx';
  size: number;
  reader: LazyChapterContentReader;
}

const getParentDir = (relativePath: string): string => {
  const slashIndex = relativePath.lastIndexOf('/');
  return slashIndex <= 0 ? '' : relativePath.slice(0, slashIndex);
};

export const inspectNovelInput = async (
  input: InspectModalityInput,
): Promise<InspectInputOutcome> => {
  const { inspectionId, files, context, errors, warnings } = input;
  let ignoredSystemFilesCount = input.initialIgnored;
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
          reader: createZipEntriesChapterReader(file.file, [toZipEntrySelection(entry)]),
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
