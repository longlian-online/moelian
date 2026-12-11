import { toast } from '@heroui/react';
import { useSyncExternalStore } from 'react';

import { isSessionInvalidatedError } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import type { OrpcErrorOverrides } from '@/lib/orpc/error';
import { queryClient } from '@/lib/query-client';
import { invalidateWorkChapterCaches } from '@/lib/query-keys';
import {
  createUploadEngine,
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  isUploadAbortError,
  sanitizeErrorMessage,
  UPLOAD_CANCELLED_MESSAGE,
} from '@moelian/upload-engine/client';
import type {
  JobCompletedEvent,
  UnitCompletedEvent,
  UploadEngine,
  UploadEngineSnapshot,
} from '@moelian/upload-engine/client';

import { createOrpcUploadTransport } from './transport';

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

export const uploadEngine: UploadEngine = createUploadEngine({
  transport: createOrpcUploadTransport(),
  isFatalAuthError: isSessionInvalidatedError,
  formatErrorMessage: formatAdminUploadError,
  onUnitCompleted: handleUploadUnitCompleted,
  onJobCompleted: notifyUploadJobCompleted,
});

export const useUploadSnapshot = (): UploadEngineSnapshot =>
  useSyncExternalStore(uploadEngine.subscribe, uploadEngine.getSnapshot, uploadEngine.getSnapshot);
