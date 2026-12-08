import { BlobReader, configure as configureZip, Uint8ArrayReader, ZipReader } from '@zip.js/zip.js';
import type { Entry, FileEntry } from '@zip.js/zip.js';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';

import { decodeZipFilename } from './encoding.ts';
import { formatByteLimit } from './xhr-put.ts';

const ZIP_RATIO_CHECK_MIN_BYTES = 10 * 1024 * 1024;

let zipConfigured = false;

const ensureZipConfigured = (): void => {
  if (zipConfigured) {
    return;
  }
  // 禁止 zip.js 隐式派生次级 Worker，防止 Vite 8 下内嵌 Blob Worker 404/CSP 失败。
  configureZip({ useWebWorkers: false });
  zipConfigured = true;
};

const zipDecodeTextHook = (
  value: Uint8Array,
  _encoding: string,
  type: 'filename' | 'comment',
): string | undefined => (type === 'filename' ? decodeZipFilename(value) : undefined);

export const isZipFileEntry = (entry: Entry): entry is FileEntry =>
  !entry.directory && 'getData' in entry && typeof entry.getData === 'function';

export interface OpenedZipArchive {
  readonly entries: ReadonlyArray<Entry>;
  readonly close: () => Promise<void>;
}

export const openZipEntries = async (source: Blob | Uint8Array): Promise<OpenedZipArchive> => {
  ensureZipConfigured();
  const reader =
    source instanceof Blob
      ? new ZipReader(new BlobReader(source), {
          useWebWorkers: false,
          decodeText: zipDecodeTextHook,
        })
      : new ZipReader(new Uint8ArrayReader(source), {
          useWebWorkers: false,
          decodeText: zipDecodeTextHook,
        });
  try {
    const entries = await reader.getEntries();
    return {
      entries,
      close: async () => {
        await reader.close();
      },
    };
  } catch (error: unknown) {
    await reader.close().catch(() => {
      // pass
    });
    throw error;
  }
};

type ZipSafetyViolationKind = 'encrypted' | 'bomb';

export interface ZipSafetyViolation {
  readonly kind: ZipSafetyViolationKind;
  readonly message: string;
  readonly path?: string;
}

export const inspectZipEntriesSafety = (
  entries: ReadonlyArray<Entry>,
): ZipSafetyViolation | null => {
  if (entries.length > UPLOAD_LIMITS.MAX_BATCH_FILES) {
    return {
      kind: 'bomb',
      message: `压缩包内条目总数超过上限（${UPLOAD_LIMITS.MAX_BATCH_FILES}）`,
    };
  }

  let totalUncompressed = 0;
  for (const entry of entries) {
    if (entry.encrypted) {
      return {
        kind: 'encrypted',
        message: `不支持加密压缩包条目：${entry.filename}`,
        path: entry.filename,
      };
    }
    if (entry.directory) {
      continue;
    }
    const uncompressed = entry.uncompressedSize;
    const compressed = entry.compressedSize;
    totalUncompressed += uncompressed;
    if (totalUncompressed > UPLOAD_LIMITS.MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      return {
        kind: 'bomb',
        message: `压缩包声明总解压体积超过 ${formatByteLimit(UPLOAD_LIMITS.MAX_ARCHIVE_UNCOMPRESSED_BYTES)} 安全上限`,
        path: entry.filename,
      };
    }
    if (
      uncompressed >= ZIP_RATIO_CHECK_MIN_BYTES &&
      (compressed <= 0 || uncompressed / compressed > UPLOAD_LIMITS.MAX_ARCHIVE_COMPRESSION_RATIO)
    ) {
      return {
        kind: 'bomb',
        message: `检测到异常高压缩比条目（超过 ${UPLOAD_LIMITS.MAX_ARCHIVE_COMPRESSION_RATIO}x）：${entry.filename}`,
        path: entry.filename,
      };
    }
  }

  return null;
};
