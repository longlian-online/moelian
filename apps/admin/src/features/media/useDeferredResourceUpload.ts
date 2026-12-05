import { useEffect, useRef, useState } from 'react';

import { isSessionInvalidatedError } from '@/lib/orpc';
import type { AdminResourceUploadType } from '@moelian/contracts/common';

import { uploadResource } from './upload-resource';
import type { UploadProgress } from './upload-resource';

interface CachedUpload {
  readonly file: File;
  readonly resourceId: number;
}

type DeferredUploadResult =
  | { readonly status: 'uploaded'; readonly resourceId: number }
  | { readonly status: 'aborted' }
  | { readonly status: 'session-invalidated' }
  | { readonly status: 'error'; readonly message: string };

export interface UseDeferredResourceUploadReturn {
  readonly uploadProgress: UploadProgress | null;
  readonly uploadIfNeeded: (
    file: File,
    fallbackErrorMessage: string,
  ) => Promise<DeferredUploadResult>;
  readonly abortUpload: () => boolean;
  readonly invalidateCache: () => void;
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
    setUploadProgress({ percent: 0, speed: '0 B/s', loaded: 0, total: file.size });

    try {
      const uploaded = await uploadResource(file, bizType, {
        signal: controller.signal,
        onProgress: (progress) => setUploadProgress(progress),
      });
      uploadAbortRef.current = null;
      setUploadProgress(null);
      cachedUploadRef.current = { file, resourceId: uploaded.resourceId };
      return { status: 'uploaded', resourceId: uploaded.resourceId };
    } catch (uploadError: unknown) {
      uploadAbortRef.current = null;
      setUploadProgress(null);
      if (isSessionInvalidatedError(uploadError)) {
        return { status: 'session-invalidated' };
      }
      if (controller.signal.aborted) {
        return { status: 'aborted' };
      }
      return {
        status: 'error',
        message: uploadError instanceof Error ? uploadError.message : fallbackErrorMessage,
      };
    }
  };

  return {
    uploadProgress,
    uploadIfNeeded,
    abortUpload,
    invalidateCache,
  };
};
