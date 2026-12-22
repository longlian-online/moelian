import { isAllowedSingleAssetExt, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { AdminSingleAssetProfileKey, SingleAssetAllowedExt } from '@moelian/contracts/common';

import { resolveImageResizeTarget } from '../core/image-compression.ts';
import { isAnimatedWebp, probeImageDimensions } from '../core/image-dimensions.ts';
import { resolveImageContentType } from '../core/mime.ts';
import { MAX_PERCENT, toBlobFromBytes } from './engine-state.ts';
import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  sanitizeErrorMessage,
  UploadEngineLocalError,
} from './transport.ts';
import type { PutObjectInput, UploadTransport } from './transport.ts';
import type {
  PrepareAssetOptions,
  PrepareAssetResult,
  UploadAssetOptions,
  UploadAssetResult,
} from './types.ts';
import type { TransportRetrier } from './unit-runner.ts';
import { detectBlobMagic } from './vfs.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import {
  computeInFlightPercent,
  createAbortError,
  formatByteLimit,
  isUploadAbortError,
} from './xhr-put.ts';

const FILE_EXT_PATTERN = /\.[^.]+$/;
const WEBP_HEADER_PROBE_BYTES = 64;

export interface AssetUploaderDeps {
  transport: UploadTransport;
  putObject: (input: PutObjectInput) => Promise<void>;
  retryTransportCall: TransportRetrier;
  ensureWorkerPool: () => UploadWorkerPool;
  now: () => number;
}

export type PrepareAssetDeps = Pick<AssetUploaderDeps, 'ensureWorkerPool' | 'now'>;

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

const resolvePreparedFileName = (
  inputName: string,
  ext: SingleAssetAllowedExt,
  hasCrop: boolean,
  outputFileName?: string,
): string => {
  if (outputFileName !== undefined && outputFileName.trim().length > 0) {
    const base = outputFileName.trim().replace(FILE_EXT_PATTERN, '') || 'asset';
    return `${base}.${ext}`;
  }
  const base = inputName.replace(FILE_EXT_PATTERN, '') || 'asset';
  return hasCrop ? `${base}-cropped.${ext}` : `${base}.${ext}`;
};

const isCompliantStaticWebpForProfile = async (
  file: File,
  profile: AdminSingleAssetProfileKey,
): Promise<boolean> => {
  if (file.size > UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES) {
    return false;
  }
  const headerBytes = new Uint8Array(await file.slice(0, WEBP_HEADER_PROBE_BYTES).arrayBuffer());
  if (isAnimatedWebp(headerBytes)) {
    return false;
  }
  const probed = probeImageDimensions(headerBytes);
  if (probed === null) {
    return false;
  }
  return !resolveImageResizeTarget(probed.width, probed.height, profile).resized;
};

export const prepareSingleAsset = async (
  deps: PrepareAssetDeps,
  file: File,
  options: PrepareAssetOptions,
  sessionSignal: AbortSignal,
): Promise<PrepareAssetResult> => {
  const maxInputLabel = formatByteLimit(UPLOAD_LIMITS.MAX_FILE_BYTES);
  const maxOutputLabel = formatByteLimit(UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES);
  if (file.size <= 0) {
    throw new UploadEngineLocalError('文件内容不能为空');
  }
  if (file.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
    throw new UploadEngineLocalError(`图片不能超过 ${maxInputLabel}`);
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
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    const rawBytes = new Uint8Array(await file.arrayBuffer());
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    const encoded = await deps.ensureWorkerPool().processImage({
      bytes: rawBytes,
      fileName: file.name,
      scope: 'single-asset',
      profile: options.profile,
      transform:
        options.crop !== undefined ? { crop: options.crop, rotation: options.rotation } : undefined,
      encodeWebp: true,
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    const slice = encoded.slices[0];
    if (!slice || !isAllowedSingleAssetExt(slice.ext)) {
      throw new UploadEngineLocalError('图片转码输出格式异常');
    }
    if (slice.bytes.byteLength > UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES) {
      throw new UploadEngineLocalError(`转码后图片仍超过 ${maxOutputLabel} 上限`);
    }

    const blob = toBlobFromBytes(slice.bytes, slice.mimeType);
    const fileName = resolvePreparedFileName(
      file.name,
      slice.ext,
      options.crop !== undefined,
      options.outputFileName,
    );
    const preparedFile = new File([blob], fileName, {
      type: slice.mimeType,
      lastModified: deps.now(),
    });

    return {
      file: preparedFile,
      width: slice.width,
      height: slice.height,
      ext: slice.ext,
      mimeType: slice.mimeType,
      size: preparedFile.size,
    };
  } catch (error: unknown) {
    throw sanitizeThrownAssetError(error, linkedSignal);
  }
};

export const uploadSingleAsset = async (
  deps: AssetUploaderDeps,
  file: File,
  options: UploadAssetOptions,
  sessionSignal: AbortSignal,
): Promise<UploadAssetResult> => {
  const maxOutputBytes = UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES;
  const maxOutputLabel = formatByteLimit(maxOutputBytes);
  const maxInputBytes =
    options.profile !== undefined ? UPLOAD_LIMITS.MAX_FILE_BYTES : maxOutputBytes;
  const maxInputLabel = formatByteLimit(maxInputBytes);

  if (file.size <= 0) {
    throw new UploadEngineLocalError('文件内容不能为空');
  }
  if (file.size > maxInputBytes) {
    throw new UploadEngineLocalError(`图片不能超过 ${maxInputLabel}`);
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

    let shouldEncodeInWorker = false;
    if (options.profile !== undefined) {
      const canPassThrough =
        magic.ext === 'webp' && (await isCompliantStaticWebpForProfile(file, options.profile));
      shouldEncodeInWorker = !canPassThrough;
    } else if (options.encodeWebp === true && magic.ext !== 'webp') {
      shouldEncodeInWorker = true;
    }

    if (shouldEncodeInWorker) {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      if (isSignalAborted(linkedSignal)) {
        throw createAbortError(linkedSignal);
      }
      const encoded = await deps.ensureWorkerPool().processImage({
        bytes: rawBytes,
        fileName: file.name,
        scope: 'single-asset',
        profile: options.profile,
        encodeWebp: true,
        allowSlicing: false,
        maxOutputBytes,
      });
      const slice = encoded.slices[0];
      if (!slice || !isAllowedSingleAssetExt(slice.ext)) {
        throw new UploadEngineLocalError('图片转码输出格式异常');
      }
      uploadBlob = toBlobFromBytes(slice.bytes, slice.mimeType);
      uploadExt = slice.ext;
      uploadContentType = slice.mimeType;
      if (uploadBlob.size > maxOutputBytes) {
        throw new UploadEngineLocalError(`转码后图片仍超过 ${maxOutputLabel} 上限`);
      }
    }

    if (uploadBlob.size > maxOutputBytes) {
      throw new UploadEngineLocalError(`图片不能超过 ${maxOutputLabel}`);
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
