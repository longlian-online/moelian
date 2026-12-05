import {
  DEFAULT_UPLOAD_TIMEOUT_MS,
  isUploadAbortError,
  MAX_IN_FLIGHT_PERCENT,
  putBlobWithProgress,
} from '@/features/upload/kernel/transfer';
import { isSessionInvalidatedError, orpcClient } from '@/lib/orpc';
import { ADMIN_RESOURCE_ALLOWED_EXTS, ADMIN_RESOURCE_MAX_BYTES } from '@moelian/contracts/admin';
import type { AdminResourceUploadType } from '@moelian/contracts/common';

type AllowedResourceImageExt = (typeof ADMIN_RESOURCE_ALLOWED_EXTS)[number];

const ALLOWED_EXT_SET: ReadonlySet<string> = new Set(ADMIN_RESOURCE_ALLOWED_EXTS);
const EXT_TO_MIME: Readonly<Record<AllowedResourceImageExt, string>> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  avif: 'image/avif',
};
const MIME_TO_EXT: Readonly<Record<string, AllowedResourceImageExt>> = Object.fromEntries(
  ADMIN_RESOURCE_ALLOWED_EXTS.map((ext) => [EXT_TO_MIME[ext], ext]),
);
const SPEED_UNITS: ReadonlyArray<string> = ['B/s', 'KB/s', 'MB/s', 'GB/s'];

export const ADMIN_IMAGE_ACCEPT: string = [
  ...new Set(ADMIN_RESOURCE_ALLOWED_EXTS.map((ext) => EXT_TO_MIME[ext])),
].join(',');

export interface UploadProgress {
  readonly percent: number;
  readonly speed: string;
  readonly loaded: number;
  readonly total: number;
}

export interface UploadResourceOptions {
  readonly onProgress?: (progress: UploadProgress) => void;
  readonly signal?: AbortSignal;
}

export interface UploadResourceResult {
  readonly resourceId: number;
  readonly url: string;
}

const createCancelError = (cause?: unknown): Error =>
  new Error('用户取消了上传', cause !== undefined ? { cause } : undefined);

const isAllowedResourceExt = (value: string): value is AllowedResourceImageExt =>
  ALLOWED_EXT_SET.has(value);

const resolveResourceExt = (file: File): AllowedResourceImageExt | null => {
  const dotIndex = file.name.lastIndexOf('.');
  if (dotIndex > -1) {
    const fromName = file.name
      .slice(dotIndex + 1)
      .trim()
      .toLowerCase();
    if (isAllowedResourceExt(fromName)) {
      return fromName;
    }
  }
  return MIME_TO_EXT[file.type.trim().toLowerCase()] ?? null;
};

const formatSpeed = (bytesPerSecond: number): string => {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return '0 B/s';
  }
  let index = 0;
  let speed = bytesPerSecond;
  while (speed >= 1024 && index < SPEED_UNITS.length - 1) {
    speed /= 1024;
    index += 1;
  }
  return `${speed.toFixed(2)} ${SPEED_UNITS[index] ?? 'B/s'}`;
};

export const uploadResource = async (
  file: File,
  type: AdminResourceUploadType,
  options: UploadResourceOptions = {},
): Promise<UploadResourceResult> => {
  const { onProgress, signal } = options;

  if (!(file instanceof File)) {
    throw new Error('文件参数无效');
  }
  if (!file.name.trim()) {
    throw new Error('文件名称无效');
  }
  if (file.size <= 0) {
    throw new Error('文件内容不能为空');
  }
  if (file.size > ADMIN_RESOURCE_MAX_BYTES) {
    throw new Error('图片不能超过 10MB');
  }

  const ext = resolveResourceExt(file);
  if (ext === null) {
    throw new Error('仅支持 WebP、PNG、JPG、AVIF 格式图片');
  }

  if (signal?.aborted) {
    throw createCancelError(signal.reason);
  }

  let created: { readonly id: number; readonly url: string };
  try {
    created = await orpcClient.admin.resources.create(
      { body: { type, ext, size: file.size } },
      signal !== undefined ? { signal } : undefined,
    );
  } catch (error: unknown) {
    if (signal?.aborted || isUploadAbortError(error, signal)) {
      throw createCancelError(signal?.reason ?? error);
    }
    if (isSessionInvalidatedError(error)) {
      throw error;
    }
    throw new Error('获取上传URL失败', { cause: error });
  }

  if (signal?.aborted) {
    throw createCancelError(signal.reason);
  }

  if (!Number.isInteger(created.id) || created.id <= 0) {
    throw new Error('获取到的资源ID无效');
  }
  if (!created.url) {
    throw new Error('获取到的上传URL无效');
  }

  let lastLoaded = 0;
  let lastTime = Date.now();
  let lastSpeed = '0 B/s';

  try {
    await putBlobWithProgress(created.url, file, {
      signal,
      timeout: DEFAULT_UPLOAD_TIMEOUT_MS,
      onProgress: ({ loaded, total }) => {
        const now = Date.now();
        const deltaTime = (now - lastTime) / 1000;
        let speedBps = 0;

        // 仅在时间推进后更新采样锚点，避免同一毫秒内触发事件丢弃字节或除零产生 Infinity。
        if (deltaTime > 0) {
          speedBps = (loaded - lastLoaded) / deltaTime;
          lastLoaded = loaded;
          lastTime = now;
        }

        lastSpeed = formatSpeed(speedBps);
        onProgress?.({
          percent: Math.min(MAX_IN_FLIGHT_PERCENT, Math.round((loaded / total) * 100)),
          speed: lastSpeed,
          loaded,
          total,
        });
      },
    });

    onProgress?.({
      percent: 100,
      speed: lastSpeed,
      loaded: file.size,
      total: file.size,
    });

    return {
      resourceId: created.id,
      url: created.url,
    };
  } catch (uploadError: unknown) {
    if (isUploadAbortError(uploadError, signal)) {
      throw createCancelError(uploadError);
    }
    throw uploadError;
  }
};
