import { toast } from '@heroui/react';

import { isSessionInvalidatedError } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import type { OrpcErrorOverrides } from '@/lib/orpc/error';
import { queryClient } from '@/lib/query-client';
import { invalidateWorkChapterCaches } from '@/lib/query-keys';
import type {
  JobCompletedEvent,
  UnitCompletedEvent,
  UploadEngine,
  UploadEngineSnapshot,
} from '@moelian/upload-engine/client';
import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  isUploadAbortError,
  sanitizeErrorMessage,
  UPLOAD_CANCELLED_MESSAGE,
} from '@moelian/upload-engine/core';

import { createOrpcUploadTransport } from './transport';

const EMPTY_UPLOAD_SNAPSHOT: UploadEngineSnapshot = {
  capsule: {
    mode: 'idle',
    focusJobId: null,
    activePhase: null,
    progressPercent: 0,
    completedUnits: 0,
    totalUnits: 0,
    queuedCount: 0,
    failedJobCount: 0,
    completedJobCount: 0,
    totalJobCount: 0,
  },
  jobs: [],
  activeJobs: [],
  completedJobs: [],
  failedJobs: [],
  hasActiveUploads: false,
};

export const formatAdminUploadError = (
  error: unknown,
  fallback = DEFAULT_UPLOAD_ERROR_MESSAGE,
  overrides?: OrpcErrorOverrides,
): string => {
  if (isUploadAbortError(error)) {
    return UPLOAD_CANCELLED_MESSAGE;
  }
  if (extractOrpcErrorCode(error) !== undefined) {
    return resolveOrpcErrorMessage(error, fallback, {
      overrides,
      sanitize: sanitizeErrorMessage,
    });
  }
  if (error instanceof Error) {
    const sanitized = sanitizeErrorMessage(error.message);
    if (sanitized.length > 0) {
      return sanitized;
    }
  }
  return fallback;
};

export const handleUploadUnitCompleted = (
  event: Pick<UnitCompletedEvent, 'workId' | 'chapterId'>,
): void => {
  invalidateWorkChapterCaches(queryClient, event.workId, event.chapterId);
};

export const notifyUploadJobCompleted = (event: JobCompletedEvent): void => {
  if (event.status === 'cancelled') {
    return;
  }
  if (event.status === 'completed') {
    if (event.replaceChapterId !== null) {
      toast.success('章节内容已替换并入库');
      return;
    }
    toast.success(
      event.publishedCount > 0
        ? `已完成 ${event.completedUnits} 话上传并发布`
        : `已完成 ${event.completedUnits} 话上传入库`,
    );
    return;
  }
  if (event.status === 'partial-failed') {
    toast.warning(
      `已完成 ${event.completedUnits} / ${event.totalUnits} 话，${event.failedUnits} 话失败，可在上传队列中重试`,
    );
    return;
  }
  if (!event.fatalAuthError) {
    toast.danger(event.error ?? DEFAULT_UPLOAD_ERROR_MESSAGE);
  }
};

// 首次真实触发上传或预处理时才按需加载客户端引擎，避免将上传与 Worker 编排代码打进首屏入口。
const createLazyAdminUploadEngine = (): UploadEngine => {
  let realEngine: UploadEngine | null = null;
  let loadingEngine: Promise<UploadEngine> | null = null;
  let detachRealListener: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const emitSnapshot = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  const loadEngine = async (): Promise<UploadEngine> => {
    if (realEngine !== null) {
      return realEngine;
    }
    loadingEngine ??= import('@moelian/upload-engine/client')
      .then(({ createUploadEngine }) => {
        const instance = createUploadEngine({
          transport: createOrpcUploadTransport(),
          isFatalAuthError: isSessionInvalidatedError,
          formatErrorMessage: formatAdminUploadError,
          onUnitCompleted: handleUploadUnitCompleted,
          onJobCompleted: notifyUploadJobCompleted,
        });
        realEngine = instance;
        detachRealListener = instance.subscribe(emitSnapshot);
        emitSnapshot();
        return instance;
      })
      .finally(() => {
        loadingEngine = null;
      });
    return loadingEngine;
  };

  return {
    enqueueChapters: async (plan) => (await loadEngine()).enqueueChapters(plan),
    control: async (jobId, action) => {
      if (realEngine === null) {
        return;
      }
      await realEngine.control(jobId, action);
    },
    prepareAsset: async (file, options) => (await loadEngine()).prepareAsset(file, options),
    uploadAsset: async (file, options) => (await loadEngine()).uploadAsset(file, options),
    processMangaImages: async (files, options) =>
      (await loadEngine()).processMangaImages(files, options),
    uploadPresignedObjects: async (items, options) =>
      (await loadEngine()).uploadPresignedObjects(items, options),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => (realEngine !== null ? realEngine.getSnapshot() : EMPTY_UPLOAD_SNAPSHOT),
    resetSession: async () => {
      if (realEngine === null && loadingEngine === null) {
        return;
      }
      const instance = realEngine ?? (await loadingEngine);
      if (instance !== null) {
        await instance.resetSession();
      }
    },
    dispose: async () => {
      const instance = realEngine ?? (loadingEngine !== null ? await loadingEngine : null);
      detachRealListener?.();
      detachRealListener = null;
      realEngine = null;
      listeners.clear();
      if (instance !== null) {
        await instance.dispose();
      }
    },
  };
};

export const uploadEngine: UploadEngine = createLazyAdminUploadEngine();
