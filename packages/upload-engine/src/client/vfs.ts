import { BlobWriter, Uint8ArrayWriter } from '@zip.js/zip.js';
import type { FileEntry } from '@zip.js/zip.js';
import { fromEvent } from 'file-selector';
import { fileTypeFromBlob } from 'file-type';

import {
  ARCHIVE_ALLOWED_EXTS,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  NOVEL_SOURCE_EXTS,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { NovelSourceExt } from '@moelian/contracts/common';

import {
  extractFileExtension,
  isOsJunkFileName,
  isOsJunkPath,
  normalizeUnicodeName,
} from '../core/index.ts';
import { UploadEngineLocalError } from './transport.ts';
import { INSPECTION_ERROR_CODES, INSPECTION_WARNING_CODES } from './types.ts';
import type {
  DragEventInput,
  InspectionErrorCode,
  InspectionIssue,
  InspectionWarningCode,
  UploadInputSource,
} from './types.ts';
import { formatByteLimit } from './xhr-put.ts';
import { inspectZipEntriesSafety, isZipFileEntry, openZipEntries } from './zip-container.ts';

const MAGIC_PEEK_BYTES = 4100;
const ZIP_LOCAL_HEADER_SIZE = 30;
const ZIP_LOCAL_HEADER_SIGNATURE = 0x04034b50;
const ZIP_LOCAL_HEADER_NAME_LEN_OFFSET = 26;
const ZIP_LOCAL_HEADER_EXTRA_LEN_OFFSET = 28;
const ZIP_COMPRESSION_STORE = 0;

const ARCHIVE_EXT_SET: ReadonlySet<string> = new Set(ARCHIVE_ALLOWED_EXTS);
const NOVEL_SOURCE_EXT_SET: ReadonlySet<string> = new Set(NOVEL_SOURCE_EXTS);
const ZIP_CONTAINER_MAGIC_EXTS: ReadonlySet<string> = new Set([
  'zip',
  'cbz',
  'docx',
  'epub',
  'odt',
  'xlsx',
  'pptx',
  'jar',
  'xpi',
  'apk',
]);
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

export type InputMagicModality = 'manga' | 'novel' | 'any';

export interface RawInputFile {
  readonly file: File;
  readonly name: string;
  readonly relativePath: string;
  readonly ext: string;
  readonly size: number;
}

export interface CollectedInputFiles {
  readonly files: ReadonlyArray<RawInputFile>;
  readonly ignoredSystemFilesCount: number;
  readonly warnings: Array<InspectionIssue<InspectionWarningCode>>;
  readonly errors: Array<InspectionIssue<InspectionErrorCode>>;
}

export interface DetectedMagicResult {
  readonly ext: string;
  readonly mime: string;
}

export interface IndexedZipEntryMeta {
  readonly rawPath: string;
  readonly normalizedPath: string;
  readonly name: string;
  readonly ext: string;
  readonly uncompressedSize: number;
  readonly compressedSize: number;
  readonly compressionMethod: number;
  readonly offset: number;
  readonly encrypted: boolean;
}

export interface IndexedZipArchive {
  readonly entries: ReadonlyArray<IndexedZipEntryMeta>;
  readonly ignoredSystemFilesCount: number;
  readonly warnings: Array<InspectionIssue<InspectionWarningCode>>;
  readonly errors: Array<InspectionIssue<InspectionErrorCode>>;
  readonly totalUncompressedBytes: number;
}

interface LazyFileReader {
  readonly name: string;
  readonly relativePath: string;
  readonly size: number;
  readonly readBytes: (signal?: AbortSignal) => Promise<Uint8Array>;
  readonly readBlob: (signal?: AbortSignal) => Promise<Blob>;
}

interface ChapterContentSession {
  readonly entries: ReadonlyArray<LazyFileReader>;
  readonly close: () => Promise<void>;
}

export interface LazyChapterContentReader {
  readonly open: (signal?: AbortSignal) => Promise<ChapterContentSession>;
}

export const isArchiveExt = (ext: string): boolean => ARCHIVE_EXT_SET.has(ext);
export const isNovelSourceExt = (ext: string): ext is NovelSourceExt =>
  NOVEL_SOURCE_EXT_SET.has(ext);
export const isUnsupportedArchiveExt = (ext: string): boolean => UNSUPPORTED_ARCHIVE_EXTS.has(ext);
export const isZipContainerMagicExt = (ext: string): boolean => ZIP_CONTAINER_MAGIC_EXTS.has(ext);
const isSplitArchiveName = (fileName: string): boolean =>
  SPLIT_ARCHIVE_NAME_PATTERN.test(fileName.trim());

const normalizeInputPath = (rawPath: string): string | null => {
  const normalized = normalizeUnicodeName(rawPath).replaceAll('\\', '/');
  if (normalized.includes('\0')) {
    return null;
  }
  const rawSegments = normalized.split('/');
  const cleanSegments: Array<string> = [];
  for (const rawSegment of rawSegments) {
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
  paths: ReadonlyArray<string>,
): { readonly wrapperDir: string | null; readonly strippedPaths: ReadonlyArray<string> } => {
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

const isReadonlyFileArray = (input: UploadInputSource): input is ReadonlyArray<File> =>
  Array.isArray(input);

const extractFileList = async (input: UploadInputSource): Promise<ReadonlyArray<File>> => {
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
  if (isReadonlyFileArray(input)) {
    return input;
  }
  const list = input;
  const files: Array<File> = [];
  for (let index = 0; index < list.length; index += 1) {
    const item = list.item(index);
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

export const detectBlobMagic = async (blob: Blob): Promise<DetectedMagicResult | null> => {
  const head = blob.slice(0, MAGIC_PEEK_BYTES);
  const detected = await fileTypeFromBlob(head);
  if (detected === undefined) {
    return null;
  }
  return { ext: detected.ext.toLowerCase(), mime: detected.mime };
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
  modality: InputMagicModality = 'any',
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
    if (magic === null || !isZipContainerMagicExt(magic.ext)) {
      return {
        code: INSPECTION_ERROR_CODES.INVALID_ARCHIVE,
        message: `文件 ${rawFile.name} 不是有效的 ZIP 归档`,
        path: rawFile.relativePath,
      };
    }
    return null;
  }

  if (rawFile.ext === 'docx' || rawFile.ext === 'epub') {
    if (magic === null || !isZipContainerMagicExt(magic.ext)) {
      return {
        code: INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
        message: `文件 ${rawFile.name} 内容与 .${rawFile.ext} 格式不符`,
        path: rawFile.relativePath,
      };
    }
    return null;
  }

  if (rawFile.ext === 'txt') {
    if (magic !== null && magic.ext !== 'xml') {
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

export const indexZipArchive = async (blob: Blob, depth: number): Promise<IndexedZipArchive> => {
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
        if (isArchiveExt(ext) && depth >= UPLOAD_LIMITS.MAX_ARCHIVE_NESTING_DEPTH) {
          errors.push({
            code: INSPECTION_ERROR_CODES.ZIP_NESTING_TOO_DEEP,
            message: `压缩包嵌套层数超过上限（最多 ${UPLOAD_LIMITS.MAX_ARCHIVE_NESTING_DEPTH} 层）：${baseName}`,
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
          compressedSize: rawEntry.compressedSize,
          compressionMethod: rawEntry.compressionMethod,
          offset: rawEntry.offset,
          encrypted: rawEntry.encrypted,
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

// 外层 STORE 子包直接按 Local File Header 偏移切片实现零拷贝懒读，不把数百 MB 合集包读入内存。
export const sliceStoredZipEntryBlob = async (
  outerBlob: Blob,
  entry: IndexedZipEntryMeta,
): Promise<Blob | null> => {
  if (
    entry.compressionMethod !== ZIP_COMPRESSION_STORE ||
    entry.encrypted ||
    entry.compressedSize !== entry.uncompressedSize
  ) {
    return null;
  }
  if (entry.offset < 0 || entry.offset + ZIP_LOCAL_HEADER_SIZE > outerBlob.size) {
    return null;
  }
  const headerBuffer = await outerBlob
    .slice(entry.offset, entry.offset + ZIP_LOCAL_HEADER_SIZE)
    .arrayBuffer();
  if (headerBuffer.byteLength < ZIP_LOCAL_HEADER_SIZE) {
    return null;
  }
  const view = new DataView(headerBuffer);
  if (view.getUint32(0, true) !== ZIP_LOCAL_HEADER_SIGNATURE) {
    return null;
  }
  const fileNameLen = view.getUint16(ZIP_LOCAL_HEADER_NAME_LEN_OFFSET, true);
  const extraFieldLen = view.getUint16(ZIP_LOCAL_HEADER_EXTRA_LEN_OFFSET, true);
  const dataOffset = entry.offset + ZIP_LOCAL_HEADER_SIZE + fileNameLen + extraFieldLen;
  const dataEnd = dataOffset + entry.compressedSize;
  if (dataEnd > outerBlob.size) {
    return null;
  }
  return outerBlob.slice(dataOffset, dataEnd, 'application/zip');
};

export const extractSingleZipEntryBlob = async (
  outerBlob: Blob,
  targetRawPath: string,
  signal?: AbortSignal,
): Promise<Blob> => {
  const archive = await openZipEntries(outerBlob);
  try {
    const match = archive.entries.find(
      (entry) => !entry.directory && entry.filename === targetRawPath,
    );
    if (!match || !isZipFileEntry(match)) {
      throw new UploadEngineLocalError(`压缩包内未找到目标条目：${targetRawPath}`);
    }
    return await match.getData(
      new BlobWriter('application/zip'),
      signal !== undefined ? { signal } : undefined,
    );
  } finally {
    await archive.close();
  }
};

export const createFilesChapterReader = (
  files: ReadonlyArray<{
    readonly file: File;
    readonly relativePath: string;
    readonly name: string;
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

export interface ZipEntrySelection {
  readonly rawPath: string;
  readonly name: string;
  readonly relativePath: string;
  readonly size: number;
}

export const createZipEntriesChapterReader = (
  archiveBlob: Blob,
  selections: ReadonlyArray<ZipEntrySelection>,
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

export const createNestedDeflateZipChapterReader = (
  outerArchiveBlob: Blob,
  innerRawPath: string,
  selections: ReadonlyArray<ZipEntrySelection>,
): LazyChapterContentReader => ({
  open: async (signal) => {
    const innerBlob = await extractSingleZipEntryBlob(outerArchiveBlob, innerRawPath, signal);
    const delegate = createZipEntriesChapterReader(innerBlob, selections);
    return delegate.open(signal);
  },
});
