import { isAllowedSingleAssetExt, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { SingleAssetAllowedExt } from '@moelian/contracts/common';

import { resolveImageContentType } from '../core/mime.ts';
import { MAX_PERCENT, toBlobFromBytes } from './engine-state.ts';
import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  sanitizeErrorMessage,
  UploadEngineLocalError,
} from './transport.ts';
import type { PutObjectInput, UploadTransport } from './transport.ts';
import type { UploadAssetOptions, UploadAssetResult } from './types.ts';
import type { TransportRetrier } from './unit-runner.ts';
import { detectBlobMagic } from './vfs.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import {
  computeInFlightPercent,
  createAbortError,
  formatByteLimit,
  isUploadAbortError,
} from './xhr-put.ts';

export interface AssetUploaderDeps {
  readonly transport: UploadTransport;
  readonly putObject: (input: PutObjectInput) => Promise<void>;
  readonly retryTransportCall: TransportRetrier;
  readonly ensureWorkerPool: () => UploadWorkerPool;
  readonly now: () => number;
}

const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;

const sanitizeThrownAssetError = (error: unknown, signal: AbortSignal): unknown => {
  if (isUploadAbortError(error, signal)) {
    return error;
  }
  if (error instanceof Error) {
    const cleaned = sanitizeErrorMessage(error.message);
    if (cleaned !== error.message) {
      return new UploadEngineLocalError(cleaned || DEFAULT_UPLOAD_ERROR_MESSAGE, { cause: error });
    }
  }
  return error;
};

export const uploadSingleAsset = async (
  deps: AssetUploaderDeps,
  file: File,
  options: UploadAssetOptions,
  sessionSignal: AbortSignal,
): Promise<UploadAssetResult> => {
  const maxSizeLabel = formatByteLimit(UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES);
  if (file.size <= 0) {
    throw new UploadEngineLocalError('文件内容不能为空');
  }
  if (file.size > UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES) {
    throw new UploadEngineLocalError(`图片不能超过 ${maxSizeLabel}`);
  }

  const linkedSignal =
    options.signal !== undefined ? AbortSignal.any([sessionSignal, options.signal]) : sessionSignal;

  if (isSignalAborted(linkedSignal)) {
    throw createAbortError(linkedSignal);
  }

  try {
    const magic = await detectBlobMagic(file);
    if (magic === null || !isAllowedSingleAssetExt(magic.ext)) {
      throw new UploadEngineLocalError('文件魔数校验未通过，仅支持 WebP、PNG、JPG、AVIF 格式图片');
    }

    let uploadBlob: Blob = file;
    let uploadExt: SingleAssetAllowedExt = magic.ext;
    let uploadContentType = resolveImageContentType(magic.ext);

    if (options.encodeWebp === true && magic.ext !== 'webp') {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      if (isSignalAborted(linkedSignal)) {
        throw createAbortError(linkedSignal);
      }
      const encoded = await deps.ensureWorkerPool().processImage({
        bytes: rawBytes,
        fileName: file.name,
        scope: 'single-asset',
        encodeWebp: true,
        allowSlicing: false,
        maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
      });
      const slice = encoded.slices[0];
      if (!slice || !isAllowedSingleAssetExt(slice.ext)) {
        throw new UploadEngineLocalError('图片转码输出格式异常');
      }
      uploadBlob = toBlobFromBytes(slice.bytes, slice.mimeType);
      uploadExt = slice.ext;
      uploadContentType = slice.mimeType;
      if (uploadBlob.size > UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES) {
        throw new UploadEngineLocalError(`转码后图片仍超过 ${maxSizeLabel} 上限`);
      }
    }

    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    const created = await deps.transport.createAssetResource(
      {
        type: options.kind,
        ext: uploadExt,
        size: uploadBlob.size,
      },
      linkedSignal,
    );

    let lastBytesPerSecond = 0;

    await deps.retryTransportCall(() => {
      let lastLoaded = 0;
      let lastTime = deps.now();
      return deps.putObject({
        url: created.url,
        blob: uploadBlob,
        contentType: uploadContentType,
        signal: linkedSignal,
        onProgress: ({ loaded, total }) => {
          const current = deps.now();
          const deltaSeconds = (current - lastTime) / 1000;
          if (deltaSeconds > 0 && loaded >= lastLoaded) {
            lastBytesPerSecond = (loaded - lastLoaded) / deltaSeconds;
            lastLoaded = loaded;
            lastTime = current;
          }
          const percent = computeInFlightPercent(loaded, total);
          options.onProgress?.(percent, {
            percent,
            loaded,
            total,
            bytesPerSecond: lastBytesPerSecond,
          });
        },
      });
    }, linkedSignal);

    const verified = await deps.transport.verifyAssetResource(created.id, linkedSignal);

    options.onProgress?.(MAX_PERCENT, {
      percent: MAX_PERCENT,
      loaded: uploadBlob.size,
      total: uploadBlob.size,
      bytesPerSecond: lastBytesPerSecond,
    });

    return {
      resourceId: verified.id,
      url: verified.url,
    };
  } catch (error: unknown) {
    throw sanitizeThrownAssetError(error, linkedSignal);
  }
};
