import { toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChangeEvent } from 'react';

import { useStagedMedia } from '@/features/media/useStagedMedia';
import type {
  StagedCropDialogBindings,
  StagedMediaState,
  UploadProgress,
} from '@/features/media/useStagedMedia';
import { isSessionInvalidatedError, orpc } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { generateDefaultCoverFile } from '../cover-canvas';
import type { WorkFormValues } from '../work-form.schema';

const WORK_TITLE_CONFLICT_CODE: AppErrorCode = 'WORK_TITLE_CONFLICT';
const WORK_CONTENT_TYPE_LOCKED_CODE: AppErrorCode = 'WORK_CONTENT_TYPE_LOCKED';
const MULTIPLE_ENDING_TAGS_CODE: AppErrorCode = 'MULTIPLE_ENDING_TAGS';
const TAG_NOT_FOUND_CODE: AppErrorCode = 'TAG_NOT_FOUND';
const RESOURCE_INVALID_CODE: AppErrorCode = 'RESOURCE_INVALID';

type WorkCoverMeta =
  | { source: 'cropped' }
  | { source: 'generated'; renderedTitle: string; renderedAuthor: string };

export type PendingCoverState = StagedMediaState<WorkCoverMeta>;

export interface WorkCoverWorkbenchBindings {
  pendingCover: PendingCoverState;
  uploadProgress: UploadProgress | null;
  cropDialogProps: StagedCropDialogBindings;
  onFileInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onSelectFile: (file: File) => void;
  onAbortUpload: () => void;
  onClearCover: () => void;
  onResetCover: () => void;
  onSelectGeneratedFile: (file: File, renderedTitle: string, renderedAuthor: string) => void;
}

interface ExecuteWorkSubmitOptions<TResult> {
  values: WorkFormValues;
  initialCoverId: number | null | undefined;
  fallbackErrorMessage: string;
  externalBusy?: boolean;
  submitRequest: (values: WorkFormValues, coverId: number | null | undefined) => Promise<TResult>;
  onContentTypeLocked?: () => void;
  onSuccess: (result: TResult, values: WorkFormValues) => Promise<void> | void;
}

interface UseWorkFormSubmissionReturn {
  pendingCover: PendingCoverState;
  isSubmitting: boolean;
  isUploadingCover: boolean;
  titleServerError: string | null;
  formError: string | null;
  coverWorkbenchBindings: WorkCoverWorkbenchBindings;
  clearServerErrors: () => void;
  abortUpload: () => boolean;
  resetCoverSession: () => void;
  executeSubmit: <TResult>(options: ExecuteWorkSubmitOptions<TResult>) => Promise<boolean>;
}

/** 统一编排新建/编辑作品的延迟封面上传、过期默认封面冲刷与领域错误映射。 */
export const useWorkFormSubmission = (): UseWorkFormSubmissionReturn => {
  const queryClient = useQueryClient();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [titleServerError, setTitleServerError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const clearServerErrors = (): void => {
    setTitleServerError((prev) => (prev !== null ? null : prev));
    setFormError((prev) => (prev !== null ? null : prev));
  };

  const media = useStagedMedia<WorkCoverMeta>({
    preset: 'workCover',
    createCroppedMeta: () => ({ source: 'cropped' }),
    onChange: clearServerErrors,
  });

  const resetCoverSession = (): void => {
    media.reset();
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
      if (media.state.kind === 'staged' && media.state.meta?.source === 'generated') {
        const trimmedTitle = values.title.trim();
        const trimmedAuthor = values.author.trim();
        if (
          media.state.meta.renderedTitle !== trimmedTitle ||
          media.state.meta.renderedAuthor !== trimmedAuthor
        ) {
          const refreshedFile = await generateDefaultCoverFile({
            author: trimmedAuthor,
            title: trimmedTitle,
          });
          media.stageFile(refreshedFile, {
            source: 'generated',
            renderedTitle: trimmedTitle,
            renderedAuthor: trimmedAuthor,
          });
        }
      }

      const uploadResult = await media.resolveForSubmit(initialCoverId);
      if (uploadResult.status !== 'ready') {
        if (uploadResult.status === 'session-invalidated') {
          return false;
        }
        if (uploadResult.status === 'aborted') {
          toast.info(media.presetConfig.uploadCancelledMessage);
          return false;
        }
        setFormError(uploadResult.message);
        return false;
      }

      const { data, error } = await safe(submitRequest(values, uploadResult.resourceId));

      if (error !== null) {
        if (isSessionInvalidatedError(error)) {
          return false;
        }
        const code = extractOrpcErrorCode(error);
        const message = resolveOrpcErrorMessage(error, fallbackErrorMessage);
        if (code === WORK_TITLE_CONFLICT_CODE) {
          setTitleServerError(message);
          return false;
        }
        if (code === WORK_CONTENT_TYPE_LOCKED_CODE) {
          setFormError(message);
          toast.warning(message);
          onContentTypeLocked?.();
          return false;
        }
        if (code === RESOURCE_INVALID_CODE) {
          media.invalidateUploadCache();
          setFormError(message);
          toast.danger(message);
          return false;
        }
        if (code === TAG_NOT_FOUND_CODE) {
          void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
          setFormError(message);
          toast.danger(message);
          return false;
        }
        if (code === MULTIPLE_ENDING_TAGS_CODE) {
          setFormError(message);
          toast.danger(message);
          return false;
        }
        setFormError(message);
        return false;
      }

      await onSuccess(data, values);
      media.reset();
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
    pendingCover: media.state,
    uploadProgress: media.uploadProgress,
    cropDialogProps: media.cropDialogProps,
    onFileInputChange: media.handleFileInputChange,
    onSelectFile: (file) => {
      clearServerErrors();
      media.selectFile(file);
    },
    onAbortUpload: () => {
      media.abortUpload();
    },
    onClearCover: media.markCleared,
    onResetCover: media.reset,
    onSelectGeneratedFile: (file, renderedTitle, renderedAuthor) => {
      media.stageFile(file, {
        source: 'generated',
        renderedTitle,
        renderedAuthor,
      });
    },
  };

  return {
    pendingCover: media.state,
    isSubmitting,
    isUploadingCover: media.uploadProgress !== null,
    titleServerError,
    formError,
    coverWorkbenchBindings,
    clearServerErrors,
    abortUpload: media.abortUpload,
    resetCoverSession,
    executeSubmit,
  };
};
