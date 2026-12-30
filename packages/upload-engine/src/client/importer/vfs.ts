import { BlobWriter, Uint8ArrayWriter } from '@zip.js/zip.js';
import type { FileEntry } from '@zip.js/zip.js';
import { fromEvent } from 'file-selector';

import {
  ARCHIVE_ALLOWED_EXTS,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  NOVEL_SOURCE_EXTS,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { NovelSourceExt } from '@moelian/contracts/common';

import { detectBlobMagic } from '../../core/file-magic.ts';
import { isOsJunkFileName, isOsJunkPath, normalizeUnicodeName } from '../../core/file-names.ts';
import { extractFileExtension } from '../../core/key-layout.ts';
import { formatByteLimit } from '../../core/upload-utils.ts';
import { UploadEngineLocalError } from '../transport.ts';
import type { LazyChapterContentReader, LazyFileReader } from '../types.ts';
import { INSPECTION_ERROR_CODES, INSPECTION_WARNING_CODES } from './types.ts';
import type {
  DragEventInput,
  InspectionErrorCode,
  InspectionIssue,
  InspectionWarningCode,
  UploadInputSource,
} from './types.ts';
import { inspectZipEntriesSafety, isZipFileEntry, openZipEntries } from './zip-container.ts';

const ARCHIVE_EXT_SET: ReadonlySet<string> = new Set(ARCHIVE_ALLOWED_EXTS);
const NOVEL_SOURCE_EXT_SET: ReadonlySet<string> = new Set(NOVEL_SOURCE_EXTS);
const UNSUPPORTED_ARCHIVE_EXTS: ReadonlySet<string> = new Set([
  'rar',
  '7z',
  'gz',
  'tar',
  'bz2',
  'xz',
  'tgz',
  'zst',
  'cab',
  'lzh',
  'arj',
  'cpio',
  'lz4',
  'iso',
]);
const SPLIT_ARCHIVE_NAME_PATTERN =
  /(?:\.z\d{2,3}|\.r\d{2,3}|\.part\d+\.(?:rar|zip)|\.(?:zip|7z)\.\d{3})$/i;

export type InputMagicModality = 'manga' | 'novel';

export interface RawInputFile {
  file: File;
  name: string;
  relativePath: string;
  ext: string;
  size: number;
}

export interface CollectedInputFiles {
  files: Array<RawInputFile>;
  ignoredSystemFilesCount: number;
  warnings: Array<InspectionIssue<InspectionWarningCode>>;
  errors: Array<InspectionIssue<InspectionErrorCode>>;
}

interface IndexedZipEntryMeta {
  rawPath: string;
  normalizedPath: string;
  name: string;
  ext: string;
  uncompressedSize: number;
}

export interface IndexedZipArchive {
  entries: Array<IndexedZipEntryMeta>;
  ignoredSystemFilesCount: number;
  warnings: Array<InspectionIssue<InspectionWarningCode>>;
  errors: Array<InspectionIssue<InspectionErrorCode>>;
  totalUncompressedBytes: number;
}

export interface ZipEntrySelection {
  rawPath: string;
  name: string;
  relativePath: string;
  size: number;
}

export const isArchiveExt = (ext: string): boolean => ARCHIVE_EXT_SET.has(ext);
export const isNovelSourceExt = (ext: string): ext is NovelSourceExt =>
  NOVEL_SOURCE_EXT_SET.has(ext);
const isUnsupportedArchiveExt = (ext: string): boolean => UNSUPPORTED_ARCHIVE_EXTS.has(ext);
const isSplitArchiveName = (fileName: string): boolean =>
  SPLIT_ARCHIVE_NAME_PATTERN.test(fileName.trim());

const normalizeInputPath = (rawPath: string): string | null => {
  const normalized = normalizeUnicodeName(rawPath).replaceAll('\\', '/');
  if (normalized.includes('\0')) {
    return null;
  }
  const cleanSegments: Array<string> = [];
  for (const rawSegment of normalized.split('/')) {
    const segment = rawSegment.trim();
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      return null;
    }
    cleanSegments.push(segment);
  }
  return cleanSegments.length > 0 ? cleanSegments.join('/') : null;
};

export const stripSingleWrapperDir = (
  paths: Array<string>,
): { wrapperDir: string | null; strippedPaths: Array<string> } => {
  if (paths.length === 0) {
    return { wrapperDir: null, strippedPaths: [] };
  }
  let sharedTop: string | null = null;
  for (const itemPath of paths) {
    const slashIndex = itemPath.indexOf('/');
    if (slashIndex <= 0) {
      return { wrapperDir: null, strippedPaths: paths };
    }
    const top = itemPath.slice(0, slashIndex);
    if (sharedTop === null) {
      sharedTop = top;
    } else if (sharedTop !== top) {
      return { wrapperDir: null, strippedPaths: paths };
    }
  }
  if (sharedTop === null) {
    return { wrapperDir: null, strippedPaths: paths };
  }
  const prefixLength = sharedTop.length + 1;
  return {
    wrapperDir: sharedTop,
    strippedPaths: paths.map((itemPath) => itemPath.slice(prefixLength)),
  };
};

const isDragEventInput = (input: UploadInputSource): input is DragEvent | DragEventInput =>
  !Array.isArray(input) &&
  typeof input === 'object' &&
  'dataTransfer' in input &&
  !('item' in input);

const isFileLike = (value: unknown): value is File =>
  typeof value === 'object' &&
  value !== null &&
  'name' in value &&
  typeof value.name === 'string' &&
  'size' in value &&
  typeof value.size === 'number' &&
  'slice' in value &&
  typeof value.slice === 'function';

const readFileRelativePath = (file: File): string => {
  if ('path' in file && typeof file.path === 'string' && file.path.trim().length > 0) {
    return file.path;
  }
  if (
    'relativePath' in file &&
    typeof file.relativePath === 'string' &&
    file.relativePath.trim().length > 0
  ) {
    return file.relativePath;
  }
  if (
    'webkitRelativePath' in file &&
    typeof file.webkitRelativePath === 'string' &&
    file.webkitRelativePath.trim().length > 0
  ) {
    return file.webkitRelativePath;
  }
  return file.name;
};

const extractFileList = async (input: UploadInputSource): Promise<Array<File>> => {
  if (isDragEventInput(input)) {
    const extracted = await fromEvent(input);
    const files: Array<File> = [];
    for (const item of extracted) {
      if (isFileLike(item)) {
        files.push(item);
      }
    }
    return files;
  }
  if (Array.isArray(input)) {
    return input;
  }
  const files: Array<File> = [];
  for (let index = 0; index < input.length; index += 1) {
    const item = input.item(index);
    if (item !== null) {
      files.push(item);
    }
  }
  return files;
};

export const collectInputFiles = async (input: UploadInputSource): Promise<CollectedInputFiles> => {
  const rawFiles = await extractFileList(input);
  const files: Array<RawInputFile> = [];
  const warnings: Array<InspectionIssue<InspectionWarningCode>> = [];
  const errors: Array<InspectionIssue<InspectionErrorCode>> = [];
  let ignoredSystemFilesCount = 0;

  for (const file of rawFiles) {
    const rawPath = readFileRelativePath(file);
    const normalizedPath = normalizeInputPath(rawPath);
    if (normalizedPath === null) {
      errors.push({
        code: INSPECTION_ERROR_CODES.INVALID_PATH,
        message: `检测到非法文件路径：${file.name}`,
        path: rawPath,
      });
      continue;
    }

    const baseName = normalizedPath.split('/').at(-1) ?? normalizeUnicodeName(file.name);
    if (isOsJunkPath(normalizedPath) || isOsJunkFileName(baseName)) {
      ignoredSystemFilesCount += 1;
      continue;
    }

    if (file.size <= 0) {
      warnings.push({
        code: INSPECTION_WARNING_CODES.ZERO_BYTE_FILE_SKIPPED,
        message: `已跳过空文件：${baseName}`,
        path: normalizedPath,
      });
      continue;
    }

    if (file.size > UPLOAD_LIMITS.MAX_INPUT_FILE_BYTES) {
      errors.push({
        code: INSPECTION_ERROR_CODES.INPUT_FILE_TOO_LARGE,
        message: `文件 ${baseName} 超过单个输入上限（${formatByteLimit(UPLOAD_LIMITS.MAX_INPUT_FILE_BYTES)}）`,
        path: normalizedPath,
      });
      continue;
    }

    files.push({
      file,
      name: baseName,
      relativePath: normalizedPath,
      ext: extractFileExtension(baseName),
      size: file.size,
    });
  }

  return {
    files,
    ignoredSystemFilesCount,
    warnings,
    errors,
  };
};

const isImageMagicAllowed = (magicExt: string, modality: InputMagicModality): boolean => {
  if (modality === 'manga') {
    return isAllowedMangaExt(magicExt);
  }
  return (
    isAllowedMangaExt(magicExt) ||
    isAllowedNovelImageExt(magicExt) ||
    isAllowedSingleAssetExt(magicExt)
  );
};

export const validateInputFileMagic = async (
  rawFile: RawInputFile,
  modality: InputMagicModality,
): Promise<InspectionIssue<InspectionErrorCode> | null> => {
  if (isSplitArchiveName(rawFile.name)) {
    return {
      code: INSPECTION_ERROR_CODES.ENCRYPTED_OR_SPLIT_ARCHIVE,
      message: `不支持分卷压缩包：${rawFile.name}`,
      path: rawFile.relativePath,
    };
  }
  if (isUnsupportedArchiveExt(rawFile.ext)) {
    return {
      code: INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
      message: `不支持的压缩格式（仅支持 .zip / .cbz）：${rawFile.name}`,
      path: rawFile.relativePath,
    };
  }

  const magic = await detectBlobMagic(rawFile.file);
  if (magic !== null && isUnsupportedArchiveExt(magic.ext)) {
    return {
      code: INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
      message: `文件 ${rawFile.name} 实际为不受支持的压缩格式（.${magic.ext}）`,
      path: rawFile.relativePath,
    };
  }

  if (isArchiveExt(rawFile.ext)) {
    if (magic?.ext !== 'zip') {
      return {
        code: INSPECTION_ERROR_CODES.INVALID_ARCHIVE,
        message: `文件 ${rawFile.name} 不是有效的 ZIP 归档`,
        path: rawFile.relativePath,
      };
    }
    return null;
  }

  if (rawFile.ext === 'docx') {
    if (magic?.ext !== 'zip') {
      return {
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `文件 ${rawFile.name} 内容与 .docx 格式不符`,
        path: rawFile.relativePath,
      };
    }
    return null;
  }

  if (rawFile.ext === 'txt') {
    if (magic !== null) {
      return {
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `文本文件 ${rawFile.name} 包含非文本二进制魔数（.${magic.ext}）`,
        path: rawFile.relativePath,
      };
    }
    return null;
  }

  if (isAllowedMangaExt(rawFile.ext) || isAllowedNovelImageExt(rawFile.ext)) {
    if (magic === null || !isImageMagicAllowed(magic.ext, modality)) {
      return {
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `图片文件 ${rawFile.name} 内容格式无效或不受当前模式支持`,
        path: rawFile.relativePath,
      };
    }
    return null;
  }

  return null;
};

export const indexSingleLevelZipArchive = async (blob: Blob): Promise<IndexedZipArchive> => {
  const entries: Array<IndexedZipEntryMeta> = [];
  const warnings: Array<InspectionIssue<InspectionWarningCode>> = [];
  const errors: Array<InspectionIssue<InspectionErrorCode>> = [];
  let ignoredSystemFilesCount = 0;
  let totalUncompressedBytes = 0;

  try {
    const archive = await openZipEntries(blob);
    try {
      const safetyViolation = inspectZipEntriesSafety(archive.entries);
      if (safetyViolation !== null) {
        errors.push({
          code:
            safetyViolation.kind === 'encrypted'
              ? INSPECTION_ERROR_CODES.ENCRYPTED_OR_SPLIT_ARCHIVE
              : INSPECTION_ERROR_CODES.ZIP_BOMB_DETECTED,
          message: safetyViolation.message,
          path: safetyViolation.path,
        });
        return {
          entries: [],
          ignoredSystemFilesCount,
          warnings,
          errors,
          totalUncompressedBytes,
        };
      }

      for (const rawEntry of archive.entries) {
        if (rawEntry.directory) {
          continue;
        }

        const normalizedPath = normalizeInputPath(rawEntry.filename);
        if (normalizedPath === null) {
          errors.push({
            code: INSPECTION_ERROR_CODES.INVALID_PATH,
            message: `压缩包包含非法路径条目：${rawEntry.filename}`,
            path: rawEntry.filename,
          });
          continue;
        }

        const baseName = normalizedPath.split('/').at(-1) ?? normalizedPath;
        if (isOsJunkPath(normalizedPath) || isOsJunkFileName(baseName)) {
          ignoredSystemFilesCount += 1;
          continue;
        }

        if (rawEntry.uncompressedSize <= 0) {
          warnings.push({
            code: INSPECTION_WARNING_CODES.ZERO_BYTE_FILE_SKIPPED,
            message: `已跳过压缩包内空文件：${baseName}`,
            path: normalizedPath,
          });
          continue;
        }

        totalUncompressedBytes += rawEntry.uncompressedSize;
        const ext = extractFileExtension(baseName);
        if (isSplitArchiveName(baseName)) {
          errors.push({
            code: INSPECTION_ERROR_CODES.ENCRYPTED_OR_SPLIT_ARCHIVE,
            message: `压缩包内包含分卷归档：${baseName}`,
            path: normalizedPath,
          });
          continue;
        }
        if (isUnsupportedArchiveExt(ext)) {
          errors.push({
            code: INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
            message: `压缩包内包含不受支持的归档格式：${baseName}`,
            path: normalizedPath,
          });
          continue;
        }
        if (isArchiveExt(ext)) {
          errors.push({
            code: INSPECTION_ERROR_CODES.ZIP_NESTING_TOO_DEEP,
            message: `不支持嵌套压缩包（${baseName}），请先在本地解压合集包后再上传单话 ZIP 或章节文件夹`,
            path: normalizedPath,
          });
          continue;
        }

        entries.push({
          rawPath: rawEntry.filename,
          normalizedPath,
          name: baseName,
          ext,
          uncompressedSize: rawEntry.uncompressedSize,
        });
      }
    } finally {
      await archive.close();
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '无法读取压缩包目录';
    errors.push({
      code: INSPECTION_ERROR_CODES.INVALID_ARCHIVE,
      message: `压缩包结构损坏或无法解析：${message}`,
    });
  }

  return {
    entries,
    ignoredSystemFilesCount,
    warnings,
    errors,
    totalUncompressedBytes,
  };
};

export const createFilesChapterReader = (
  files: Array<{
    file: File;
    relativePath: string;
    name: string;
  }>,
): LazyChapterContentReader => ({
  open: async () => ({
    entries: files.map((item) => ({
      name: item.name,
      relativePath: item.relativePath,
      size: item.file.size,
      readBytes: async () => new Uint8Array(await item.file.arrayBuffer()),
      readBlob: async () => item.file,
    })),
    close: async () => undefined,
  }),
});

export const createZipEntriesChapterReader = (
  archiveBlob: Blob,
  selections: Array<ZipEntrySelection>,
): LazyChapterContentReader => ({
  open: async () => {
    const archive = await openZipEntries(archiveBlob);
    try {
      const entryMap = new Map<string, FileEntry>();
      for (const entry of archive.entries) {
        if (isZipFileEntry(entry)) {
          entryMap.set(entry.filename, entry);
        }
      }

      const lazyEntries: Array<LazyFileReader> = [];
      for (const selection of selections) {
        const zipEntry = entryMap.get(selection.rawPath);
        if (!zipEntry) {
          throw new UploadEngineLocalError(`压缩包内缺少预期文件：${selection.name}`);
        }
        lazyEntries.push({
          name: selection.name,
          relativePath: selection.relativePath,
          size: selection.size,
          readBytes: (signal) =>
            zipEntry.getData(new Uint8ArrayWriter(), signal !== undefined ? { signal } : undefined),
          readBlob: (signal) =>
            zipEntry.getData(new BlobWriter(), signal !== undefined ? { signal } : undefined),
        });
      }

      return {
        entries: lazyEntries,
        close: archive.close,
      };
    } catch (error: unknown) {
      await archive.close().catch(() => {
        // pass
      });
      throw error;
    }
  },
});
