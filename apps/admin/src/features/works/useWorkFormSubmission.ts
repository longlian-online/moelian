import { toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useState } from 'react';

import { generateDefaultCoverFile } from '@/features/media/cover-canvas';
import { useDeferredResourceUpload } from '@/features/media/useDeferredResourceUpload';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { extractWorkErrorMessage } from './work-display';
import type { WorkFormValues } from './work-form.schema';
import { usePendingWorkCover } from './WorkCoverWorkbench';
import type { PendingCoverState, WorkCoverWorkbenchProps } from './WorkCoverWorkbench';

const WORK_TITLE_CONFLICT_CODE: AppErrorCode = 'WORK_TITLE_CONFLICT';
const WORK_CONTENT_TYPE_LOCKED_CODE: AppErrorCode = 'WORK_CONTENT_TYPE_LOCKED';
const MULTIPLE_ENDING_TAGS_CODE: AppErrorCode = 'MULTIPLE_ENDING_TAGS';
const TAG_NOT_FOUND_CODE: AppErrorCode = 'TAG_NOT_FOUND';
const RESOURCE_INVALID_CODE: AppErrorCode = 'RESOURCE_INVALID';

interface ExecuteWorkSubmitOptions<TResult> {
  readonly values: WorkFormValues;
  readonly initialCoverId: number | null | undefined;
  readonly fallbackErrorMessage: string;
  readonly externalBusy?: boolean;
  readonly submitRequest: (
    values: WorkFormValues,
    coverId: number | null | undefined,
  ) => Promise<TResult>;
  readonly onContentTypeLocked?: () => void;
  readonly onSuccess: (result: TResult, values: WorkFormValues) => Promise<void> | void;
}

type WorkCoverWorkbenchBindings = Pick<
  WorkCoverWorkbenchProps,
  | 'pendingCover'
  | 'uploadProgress'
  | 'onAbortUpload'
  | 'onClearCover'
  | 'onResetCover'
  | 'onSelectCroppedFile'
  | 'onSelectGeneratedFile'
>;

export interface UseWorkFormSubmissionReturn {
  readonly pendingCover: PendingCoverState;
  readonly isSubmitting: boolean;
  readonly isUploadingCover: boolean;
  readonly titleServerError: string | null;
  readonly formError: string | null;
  readonly coverWorkbenchBindings: WorkCoverWorkbenchBindings;
  readonly clearServerErrors: () => void;
  readonly abortUpload: () => boolean;
  readonly resetCoverSession: () => void;
  readonly executeSubmit: <TResult>(options: ExecuteWorkSubmitOptions<TResult>) => Promise<boolean>;
}

/** 统一编排新建/编辑作品的延迟封面上传、过期默认封面冲刷与领域错误映射。 */
export const useWorkFormSubmission = (): UseWorkFormSubmissionReturn => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [titleServerError, setTitleServerError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const pendingCoverCtrl = usePendingWorkCover();
  const deferredUpload = useDeferredResourceUpload('Cover');

  const clearServerErrors = (): void => {
    setTitleServerError((prev) => (prev !== null ? null : prev));
    setFormError((prev) => (prev !== null ? null : prev));
  };

  const resetCoverSession = (): void => {
    deferredUpload.invalidateCache();
    pendingCoverCtrl.resetToUnchanged();
    clearServerErrors();
  };

  const executeSubmit = async <TResult>({
    values,
    initialCoverId,
    fallbackErrorMessage,
    externalBusy = false,
    submitRequest,
    onContentTypeLocked,
    onSuccess,
  }: ExecuteWorkSubmitOptions<TResult>): Promise<boolean> => {
    if (isSubmitting || externalBusy) {
      return false;
    }

    setTitleServerError(null);
    setFormError(null);
    setIsSubmitting(true);

    const runSubmit = async (): Promise<boolean> => {
      let nextCoverId = initialCoverId;
      const { pendingCover } = pendingCoverCtrl;

      if (pendingCover.kind === 'cropped' || pendingCover.kind === 'generated') {
        let fileToUpload = pendingCover.file;

        if (pendingCover.kind === 'generated') {
          const trimmedTitle = values.title.trim();
          const trimmedAuthor = values.author.trim();
          if (
            pendingCover.renderedTitle !== trimmedTitle ||
            pendingCover.renderedAuthor !== trimmedAuthor
          ) {
            fileToUpload = await generateDefaultCoverFile({
              author: trimmedAuthor,
              title: trimmedTitle,
            });
            deferredUpload.invalidateCache();
            pendingCoverCtrl.setGeneratedFile(fileToUpload, trimmedTitle, trimmedAuthor);
          }
        }

        const uploadResult = await deferredUpload.uploadIfNeeded(
          fileToUpload,
          '封面上传失败，请稍后重试',
        );
        if (uploadResult.status !== 'uploaded') {
          if (uploadResult.status === 'session-invalidated') {
            return false;
          }
          if (uploadResult.status === 'aborted') {
            toast.info('已取消封面上传');
            return false;
          }
          setFormError(uploadResult.message);
          return false;
        }
        nextCoverId = uploadResult.resourceId;
      } else if (pendingCover.kind === 'cleared') {
        nextCoverId = null;
      }

      const { data, error } = await safe(submitRequest(values, nextCoverId));

      if (error !== null) {
        if (isSessionInvalidatedError(error)) {
          return false;
        }
        const code = extractOrpcErrorCode(error);
        if (code === WORK_TITLE_CONFLICT_CODE) {
          setTitleServerError(
            extractWorkErrorMessage(error, APP_ERRORS.WORK_TITLE_CONFLICT.message),
          );
          return false;
        }
        if (code === WORK_CONTENT_TYPE_LOCKED_CODE) {
          const message = extractWorkErrorMessage(
            error,
            APP_ERRORS.WORK_CONTENT_TYPE_LOCKED.message,
          );
          setFormError(message);
          toast.warning(message);
          onContentTypeLocked?.();
          return false;
        }
        if (code === RESOURCE_INVALID_CODE) {
          deferredUpload.invalidateCache();
          const message = extractWorkErrorMessage(error, APP_ERRORS.RESOURCE_INVALID.message);
          setFormError(message);
          toast.danger(message);
          return false;
        }
        if (code === TAG_NOT_FOUND_CODE) {
          void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
          const message = extractWorkErrorMessage(error, APP_ERRORS.TAG_NOT_FOUND.message);
          setFormError(message);
          toast.danger(message);
          return false;
        }
        if (code === MULTIPLE_ENDING_TAGS_CODE) {
          const message = extractWorkErrorMessage(error, APP_ERRORS.MULTIPLE_ENDING_TAGS.message);
          setFormError(message);
          toast.danger(message);
          return false;
        }
        setFormError(extractWorkErrorMessage(error, fallbackErrorMessage));
        return false;
      }

      await onSuccess(data, values);
      deferredUpload.invalidateCache();
      pendingCoverCtrl.resetToUnchanged();
      return true;
    };

    let succeeded = false;
    try {
      succeeded = await runSubmit();
    } catch (unexpected: unknown) {
      setFormError(
        unexpected instanceof Error && unexpected.message.trim().length > 0
          ? unexpected.message
          : fallbackErrorMessage,
      );
    }
    setIsSubmitting(false);
    return succeeded;
  };

  const coverWorkbenchBindings: WorkCoverWorkbenchBindings = {
    pendingCover: pendingCoverCtrl.pendingCover,
    uploadProgress: deferredUpload.uploadProgress,
    onAbortUpload: () => {
      deferredUpload.abortUpload();
    },
    onClearCover: () => {
      deferredUpload.invalidateCache();
      pendingCoverCtrl.clearExistingCover();
      clearServerErrors();
    },
    onResetCover: () => {
      deferredUpload.invalidateCache();
      pendingCoverCtrl.resetToUnchanged();
      clearServerErrors();
    },
    onSelectCroppedFile: (file) => {
      deferredUpload.invalidateCache();
      pendingCoverCtrl.setCroppedFile(file);
      clearServerErrors();
    },
    onSelectGeneratedFile: (file, renderedTitle, renderedAuthor) => {
      deferredUpload.invalidateCache();
      pendingCoverCtrl.setGeneratedFile(file, renderedTitle, renderedAuthor);
      clearServerErrors();
    },
  };

  return {
    pendingCover: pendingCoverCtrl.pendingCover,
    isSubmitting,
    isUploadingCover: deferredUpload.uploadProgress !== null,
    titleServerError,
    formError,
    coverWorkbenchBindings,
    clearServerErrors,
    abortUpload: deferredUpload.abortUpload,
    resetCoverSession,
    executeSubmit,
  };
};
