/**
 * 后台单资源图片（封面、头像等）预处理与直传执行模块。
 * 提供纯本地暂存转码（prepareSingleAsset）与完整申请-直传-核验闭环（uploadSingleAsset）。
 */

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

/** 封装 signal.aborted 读取，避免 TS 在跨 await 控制流中过度收窄布尔值。 */
const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;

/** 对单资源流程抛出的异常执行 URL 与签名参数脱敏，中止异常保持原样透传。 */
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

/** 仅当文件名末尾属于已知单资源图片扩展名时剥离后缀，保留自定义名称中的其它点号。 */
const stripKnownAssetExtension = (name: string): string => {
  const trimmed = name.trim();
  const ext = extractFileExtension(trimmed);
  return isAllowedSingleAssetExt(ext) ? extractFileStem(trimmed) : trimmed;
};

/** 按输出扩展名、自定义文件名或裁剪标记生成本地暂存 File 的最终文件名。 */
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

/**
 * 单资源图片统一准备管线：空文件/体积与魔数校验 → 合规静态 WebP 零转码直通 → Worker 裁剪转码。
 * 显式拒绝动图 WebP，并校验最终字节体积不超过单资源上限。
 */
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

/**
 * 仅在本地执行单资源裁剪/旋转/WebP 转码并返回可直接暂存或预览的 File（不发起网络请求）。
 * 强制产出 WebP（allowOriginalFallback=false），确保后续表单提交直传时无需二次进入 Worker。
 */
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

/**
 * 执行单资源完整上传闭环：本地校验/按需转码 → 申请预签名槽位 → 带重试与速率统计 PUT → 服务端核验。
 * 仅在服务端核验通过后才回调 100% 进度并返回持久化 resourceId 与读取 URL。
 */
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
