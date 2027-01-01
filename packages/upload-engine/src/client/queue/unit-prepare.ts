import PQueue from 'p-queue';

import type { ChapterUploadFile } from '@moelian/contracts/common';
import {
  ContentType,
  extractFileExtension,
  isAllowedMangaExt,
  isNovelSourceExt,
  NOVEL_INDEX_FILENAME,
  UPLOAD_LIMITS,
  validateChapterUploadManifest,
} from '@moelian/contracts/common';

import { formatMangaPageName } from '../../core/key-layout.ts';
import { NOVEL_INDEX_CONTENT_TYPE } from '../../core/mime.ts';
import { isSignalAborted } from '../../core/upload-utils.ts';
import type { UploadWorkerPool } from '../media/worker-pool.ts';
import type { ProcessImageResult } from '../media/worker-types.ts';
import { createAbortError } from '../shared/abort.ts';
import { toBlobFromBytes } from '../shared/bytes.ts';
import { UploadEngineLocalError } from '../shared/errors.ts';
import type { MutableUnitState } from './engine-state.ts';

export interface UnitPrepareDeps {
  ensureWorkerPool: () => UploadWorkerPool;
  workerConcurrency: number;
  emitState: () => void;
}

export const prepareUnitBlobs = async (
  deps: UnitPrepareDeps,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const reader = unit.sourceReader;
  if (reader === undefined) {
    throw new UploadEngineLocalError('缺少原始文件来源，请重新选择文件上传');
  }

  unit.status = 'preparing';
  deps.emitState();

  const pool = deps.ensureWorkerPool();
  const manifestFiles: Array<ChapterUploadFile> = [];
  const stagedBlobs = new Map<string, Blob>();
  const contentSession = await reader.open(signal);

  try {
    try {
      if (isSignalAborted(signal)) {
        throw createAbortError(signal);
      }

      if (unit.contentType === ContentType.Manga) {
        const sourceEntries = contentSession.entries;
        const processedByIndex: Array<ProcessImageResult | undefined> = Array.from({
          length: sourceEntries.length,
        });
        const processQueue = new PQueue({ concurrency: deps.workerConcurrency });
        const processTasks = sourceEntries.map((entry, idx) =>
          processQueue.add(async () => {
            if (isSignalAborted(signal)) {
              return;
            }
            const rawBytes = await entry.readBytes(signal);
            if (isSignalAborted(signal)) {
              return;
            }
            processedByIndex[idx] = await pool.processImage({
              bytes: rawBytes,
              fileName: entry.name,
              scope: 'manga',
              profile: 'mangaPage',
              allowSlicing: true,
              maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
            });
          }),
        );
        await Promise.all(processTasks);
        if (isSignalAborted(signal)) {
          throw createAbortError(signal);
        }

        let pageIndex = 0;
        for (let idx = 0; idx < sourceEntries.length; idx += 1) {
          const processed = processedByIndex[idx];
          if (!processed) {
            continue;
          }
          for (const slice of processed.slices) {
            if (!isAllowedMangaExt(slice.ext)) {
              throw new UploadEngineLocalError(
                `图片「${sourceEntries[idx]?.name ?? ''}」转码输出格式异常`,
              );
            }
            const storageName = formatMangaPageName(pageIndex, slice.ext);
            stagedBlobs.set(storageName, toBlobFromBytes(slice.bytes, slice.mimeType));
            manifestFiles.push({
              storageName,
              size: slice.bytes.byteLength,
              ...(slice.width > 0 && slice.height > 0
                ? { width: slice.width, height: slice.height }
                : {}),
            });
            pageIndex += 1;
          }
        }
      } else {
        const entry = contentSession.entries[0];
        if (!entry) {
          throw new UploadEngineLocalError(`小说章节 ${unit.title} 缺少源文档`);
        }
        const ext = extractFileExtension(entry.name);
        if (!isNovelSourceExt(ext)) {
          throw new UploadEngineLocalError(`不支持的小说源文件格式：${entry.name}`);
        }
        const rawBytes = await entry.readBytes(signal);
        const parsed = await pool.processNovelDocument({
          format: ext,
          bytes: rawBytes,
          fileName: entry.name,
        });

        stagedBlobs.set(
          NOVEL_INDEX_FILENAME,
          toBlobFromBytes(parsed.indexJsonBytes, NOVEL_INDEX_CONTENT_TYPE),
        );
        manifestFiles.push({
          storageName: NOVEL_INDEX_FILENAME,
          size: parsed.indexJsonBytes.byteLength,
        });

        for (const image of parsed.images) {
          stagedBlobs.set(image.storageName, toBlobFromBytes(image.bytes, image.mimeType));
          manifestFiles.push({
            storageName: image.storageName,
            size: image.bytes.byteLength,
          });
        }
      }
    } finally {
      await contentSession.close();
    }

    const validation = validateChapterUploadManifest(unit.contentType, manifestFiles);
    if (!validation.valid) {
      throw new UploadEngineLocalError(validation.issues[0]?.message ?? '章节文件清单校验未通过');
    }

    unit.files = manifestFiles;
    unit.totalBytes = validation.totalBytes;
    unit.blobs.clear();
    for (const [storageName, blob] of stagedBlobs) {
      unit.blobs.set(storageName, blob);
    }
    deps.emitState();
  } catch (error: unknown) {
    stagedBlobs.clear();
    unit.blobs.clear();
    throw error;
  }
};
