import {
  extractFileExtension,
  extractFileStem,
  isAllowedSingleAssetExt,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { AdminSingleAssetProfileKey, SingleAssetAllowedExt } from '@moelian/contracts/common';

import { detectBlobMagic } from '../core/file-magic.ts';
import { inspectWebpPassThrough } from '../core/image-compression.ts';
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
import type { UploadWorkerPool } from './worker-pool.ts';
import type { ImageCropTransform } from './worker-types.ts';
import {
  computeInFlightPercent,
  createAbortError,
  formatByteLimit,
  isUploadAbortError,
} from './xhr-put.ts';

const WEBP_HEADER_PROBE_BYTES = 64;

export interface AssetUploaderDeps {
  transport: UploadTransport;
  putObject: (input: PutObjectInput) => Promise<void>;
  retryTransportCall: TransportRetrier;
  ensureWorkerPool: () => UploadWorkerPool;
  now: () => number;
}

export type PrepareAssetDeps = Pick<AssetUploaderDeps, 'ensureWorkerPool' | 'now'>;

interface ResolvedSingleAssetPayload {
  blob: Blob;
  ext: SingleAssetAllowedExt;
  mimeType: string;
  width: number;
  height: number;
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

const stripKnownAssetExtension = (name: string): string => {
  const trimmed = name.trim();
  const ext = extractFileExtension(trimmed);
  return isAllowedSingleAssetExt(ext) ? extractFileStem(trimmed) : trimmed;
};

const resolvePreparedFileName = (
  inputName: string,
  ext: SingleAssetAllowedExt,
  hasCrop: boolean,
  outputFileName?: string,
): string => {
  if (outputFileName !== undefined && outputFileName.trim().length > 0) {
    const base = stripKnownAssetExtension(outputFileName) || 'asset';
    return `${base}.${ext}`;
  }
  const base = extractFileStem(inputName.trim()) || 'asset';
  return hasCrop ? `${base}-cropped.${ext}` : `${base}.${ext}`;
};

const resolveSingleAssetPayload = async (
  deps: Pick<AssetUploaderDeps, 'ensureWorkerPool'>,
  file: File,
  profile: AdminSingleAssetProfileKey,
  linkedSignal: AbortSignal,
  options: {
    transform?: ImageCropTransform;
    allowOriginalFallback: boolean;
  },
): Promise<ResolvedSingleAssetPayload> => {
  const maxOutputBytes = UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES;
  const maxInputLabel = formatByteLimit(UPLOAD_LIMITS.MAX_FILE_BYTES);
  const maxOutputLabel = formatByteLimit(maxOutputBytes);

  if (file.size <= 0) {
    throw new UploadEngineLocalError('文件内容不能为空');
  }
  if (file.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
    throw new UploadEngineLocalError(`图片不能超过 ${maxInputLabel}`);
  }
  if (isSignalAborted(linkedSignal)) {
    throw createAbortError(linkedSignal);
  }

  const magic = await detectBlobMagic(file);
  if (magic === null || !isAllowedSingleAssetExt(magic.ext)) {
    throw new UploadEngineLocalError('文件魔数校验未通过，仅支持 WebP、PNG、JPG、AVIF 格式图片');
  }
  if (isSignalAborted(linkedSignal)) {
    throw createAbortError(linkedSignal);
  }

  const hasTransform = options.transform !== undefined;
  if (magic.ext === 'webp') {
    const headerBytes = new Uint8Array(await file.slice(0, WEBP_HEADER_PROBE_BYTES).arrayBuffer());
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }
    const webpCheck = inspectWebpPassThrough(headerBytes, {
      profile,
      allowAnimatedPassThrough: false,
      allowSlicing: false,
    });
    if (webpCheck.animated) {
      throw new UploadEngineLocalError(`图片 ${file.name} 为动图 WebP，当前场景仅支持静态图片`);
    }
    if (!hasTransform && webpCheck.passThrough && file.size <= maxOutputBytes) {
      return {
        blob: file,
        ext: 'webp',
        mimeType: resolveImageContentType('webp'),
        width: webpCheck.probed?.width ?? 0,
        height: webpCheck.probed?.height ?? 0,
      };
    }
  }

  const rawBytes = new Uint8Array(await file.arrayBuffer());
  if (isSignalAborted(linkedSignal)) {
    throw createAbortError(linkedSignal);
  }

  const encoded = await deps.ensureWorkerPool().processImage({
    bytes: rawBytes,
    fileName: file.name,
    scope: 'single-asset',
    profile,
    transform: options.transform,
    allowSlicing: false,
    allowOriginalFallback: options.allowOriginalFallback,
    maxOutputBytes,
  });
  if (isSignalAborted(linkedSignal)) {
    throw createAbortError(linkedSignal);
  }

  const slice = encoded.slices[0];
  if (!slice || !isAllowedSingleAssetExt(slice.ext)) {
    throw new UploadEngineLocalError('图片转码输出格式异常');
  }
  if (slice.bytes.byteLength > maxOutputBytes) {
    throw new UploadEngineLocalError(`转码后图片仍超过 ${maxOutputLabel} 上限`);
  }

  return {
    blob: toBlobFromBytes(slice.bytes, slice.mimeType),
    ext: slice.ext,
    mimeType: slice.mimeType,
    width: slice.width,
    height: slice.height,
  };
};

export const prepareSingleAsset = async (
  deps: PrepareAssetDeps,
  file: File,
  options: PrepareAssetOptions,
  sessionSignal: AbortSignal,
): Promise<PrepareAssetResult> => {
  const linkedSignal =
    options.signal !== undefined ? AbortSignal.any([sessionSignal, options.signal]) : sessionSignal;

  try {
    const payload = await resolveSingleAssetPayload(deps, file, options.profile, linkedSignal, {
      transform:
        options.crop !== undefined ? { crop: options.crop, rotation: options.rotation } : undefined,
      // 暂存预处理（含默认封面临时 PNG）始终产出 WebP，保证提交期直传零二次进入 Worker。
      allowOriginalFallback: false,
    });
    const fileName = resolvePreparedFileName(
      file.name,
      payload.ext,
      options.crop !== undefined,
      options.outputFileName,
    );
    const preparedFile = new File([payload.blob], fileName, {
      type: payload.mimeType,
      lastModified: deps.now(),
    });

    return {
      file: preparedFile,
      width: payload.width,
      height: payload.height,
      ext: payload.ext,
      mimeType: payload.mimeType,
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
  const linkedSignal =
    options.signal !== undefined ? AbortSignal.any([sessionSignal, options.signal]) : sessionSignal;

  try {
    const payload = await resolveSingleAssetPayload(deps, file, options.profile, linkedSignal, {
      allowOriginalFallback: true,
    });

    const created = await deps.transport.createAssetResource(
      {
        type: options.kind,
        ext: payload.ext,
        size: payload.blob.size,
      },
      linkedSignal,
    );

    let lastBytesPerSecond = 0;

    await deps.retryTransportCall(() => {
      let lastLoaded = 0;
      let lastTime = deps.now();
      return deps.putObject({
        url: created.url,
        blob: payload.blob,
        contentType: payload.mimeType,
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
      loaded: payload.blob.size,
      total: payload.blob.size,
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
