import { safe } from '@orpc/client';
import { useEffect, useRef, useState } from 'react';

import { formatAdminUploadError, uploadEngine } from '@/features/upload/engine';
import { isSessionInvalidatedError } from '@/lib/orpc/client';
import type { AdminResourceUploadType } from '@moelian/contracts/common';
import { formatTransferSpeed, isUploadAbortError } from '@moelian/upload-engine/client';

export interface UploadProgress {
  percent: number;
  speed: string;
  loaded: number;
  total: number;
}

interface CachedUpload {
  file: File;
  resourceId: number;
}

type DeferredUploadResult =
  | { status: 'uploaded'; resourceId: number }
  | { status: 'aborted' }
  | { status: 'session-invalidated' }
  | { status: 'error'; message: string };

export interface UseDeferredResourceUploadReturn {
  uploadProgress: UploadProgress | null;
  uploadIfNeeded: (file: File, fallbackErrorMessage: string) => Promise<DeferredUploadResult>;
  abortUpload: () => boolean;
  invalidateCache: () => void;
}

/** 按 File 实例缓存已传 resourceId，避免表单重试提交重复直传遗留孤儿对象。 */
export const useDeferredResourceUpload = (
  bizType: AdminResourceUploadType,
): UseDeferredResourceUploadReturn => {
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const cachedUploadRef = useRef<CachedUpload | null>(null);

  useEffect(
    () => () => {
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
    },
    [],
  );

  const abortUpload = (): boolean => {
    if (uploadAbortRef.current === null) {
      return false;
    }
    uploadAbortRef.current.abort();
    uploadAbortRef.current = null;
    setUploadProgress(null);
    return true;
  };

  const invalidateCache = (): void => {
    cachedUploadRef.current = null;
  };

  const uploadIfNeeded = async (
    file: File,
    fallbackErrorMessage: string,
  ): Promise<DeferredUploadResult> => {
    if (cachedUploadRef.current?.file === file) {
      return { status: 'uploaded', resourceId: cachedUploadRef.current.resourceId };
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadProgress({
      percent: 0,
      speed: formatTransferSpeed(0),
      loaded: 0,
      total: file.size,
    });

    const { data, error } = await safe(
      uploadEngine.uploadAsset(file, {
        kind: bizType,
        encodeWebp: false,
        signal: controller.signal,
        onProgress: (percent, detail) => {
          if (uploadAbortRef.current !== controller) {
            return;
          }
          setUploadProgress({
            percent,
            speed: formatTransferSpeed(detail.bytesPerSecond),
            loaded: detail.loaded,
            total: detail.total,
          });
        },
      }),
    );

    if (uploadAbortRef.current === controller) {
      uploadAbortRef.current = null;
      setUploadProgress(null);
    }

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return { status: 'session-invalidated' };
      }
      if (isUploadAbortError(error, controller.signal)) {
        return { status: 'aborted' };
      }
      return {
        status: 'error',
        message: formatAdminUploadError(error, fallbackErrorMessage),
      };
    }

    cachedUploadRef.current = { file, resourceId: data.resourceId };
    return { status: 'uploaded', resourceId: data.resourceId };
  };

  return {
    uploadProgress,
    uploadIfNeeded,
    abortUpload,
    invalidateCache,
  };
};
