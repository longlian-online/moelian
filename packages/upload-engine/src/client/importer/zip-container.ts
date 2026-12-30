/**
 * ZIP 容器读取与压缩包安全检查模块（基于 @zip.js/zip.js，禁用次级 Worker）。
 * 提供带 CJK 文件名解码钩子的条目打开器，以及加密包与 ZIP 炸弹体积/压缩比拦截。
 */

import { BlobReader, configure as configureZip, Uint8ArrayReader, ZipReader } from '@zip.js/zip.js';
import type { Entry, FileEntry } from '@zip.js/zip.js';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';

import { formatByteLimit } from '../../core/upload-utils.ts';
import { decodeZipFilename } from './encoding.ts';

const ZIP_RATIO_CHECK_MIN_BYTES = 10 * 1024 * 1024;

let zipConfigured = false;

/** 全局一次性初始化 zip.js 配置，关闭次级 Worker 以兼容 Vite 8 与严格 CSP。 */
const ensureZipConfigured = (): void => {
  if (zipConfigured) {
    return;
  }
  // 禁止 zip.js 隐式派生次级 Worker，防止 Vite 8 下内嵌 Blob Worker 404/CSP 失败。
  configureZip({ useWebWorkers: false });
  zipConfigured = true;
};

/** zip.js 文本解码回调，仅对非 UTF-8 标志的文件名委托 decodeZipFilename 还原。 */
const zipDecodeTextHook = (
  value: Uint8Array,
  _encoding: string,
  type: 'filename' | 'comment',
): string | undefined => (type === 'filename' ? decodeZipFilename(value) : undefined);

/** 类型守卫：判断 ZIP 条目为可读取数据的文件条目而非目录条目。 */
export const isZipFileEntry = (entry: Entry): entry is FileEntry =>
  !entry.directory && 'getData' in entry && typeof entry.getData === 'function';

export interface OpenedZipArchive {
  entries: Array<Entry>;
  close: () => Promise<void>;
}

/**
 * 打开 Blob 或字节数组形式的 ZIP 归档并读取目录条目表，调用方须在用完后执行 close()。
 * 读取目录失败时自动释放底层 ZipReader，避免文件句柄泄漏。
 */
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
  kind: ZipSafetyViolationKind;
  message: string;
  path?: string;
}

/**
 * 在解压前按目录头元数据扫描加密条目、条目总数、总解压体积与异常压缩比（防 ZIP 炸弹）。
 * 发现首条违规即返回结构化拦截结果，全部合规返回 null。
 */
export const inspectZipEntriesSafety = (entries: Array<Entry>): ZipSafetyViolation | null => {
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
