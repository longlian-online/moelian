import { Button, Label, ProgressBar, Spinner, toast } from '@heroui/react';
import { ImagePlus, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { WORK_COVER_ASPECT_RATIO, WorkCover } from '@/components/WorkCover';
import { generateDefaultCoverFile } from '@/features/media/cover-canvas';
import { CoverCropDialog } from '@/features/media/CoverCropDialog';
import { useCoverCrop } from '@/features/media/useCoverCrop';
import type { UploadProgress } from '@/features/media/useDeferredResourceUpload';
import { ADMIN_ASSET_ACCEPT } from '@moelian/upload-engine/client';

export type PendingCoverState =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'cropped'; readonly file: File; readonly previewUrl: string }
  | {
      readonly kind: 'generated';
      readonly file: File;
      readonly previewUrl: string;
      readonly renderedTitle: string;
      readonly renderedAuthor: string;
    }
  | { readonly kind: 'cleared' };

export interface UsePendingWorkCoverReturn {
  readonly pendingCover: PendingCoverState;
  readonly setCroppedFile: (file: File) => void;
  readonly setGeneratedFile: (file: File, renderedTitle: string, renderedAuthor: string) => void;
  readonly clearExistingCover: () => void;
  readonly resetToUnchanged: () => void;
}

const AUTO_REDRAW_DEBOUNCE_MS = 300;

/** 独占维护本地待上传封面 ObjectURL，切换、重绘或卸载时立即释放防泄漏。 */
export const usePendingWorkCover = (): UsePendingWorkCoverReturn => {
  const [pendingCover, setPendingCover] = useState<PendingCoverState>({ kind: 'unchanged' });
  const previewUrlRef = useRef<string | null>(null);

  const revokeCurrentPreview = (): void => {
    if (previewUrlRef.current !== null) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  useEffect(
    () => () => {
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    },
    [],
  );

  const setCroppedFile = (file: File): void => {
    revokeCurrentPreview();
    const previewUrl = URL.createObjectURL(file);
    previewUrlRef.current = previewUrl;
    setPendingCover({ kind: 'cropped', file, previewUrl });
  };

  const setGeneratedFile = (file: File, renderedTitle: string, renderedAuthor: string): void => {
    revokeCurrentPreview();
    const previewUrl = URL.createObjectURL(file);
    previewUrlRef.current = previewUrl;
    setPendingCover({ kind: 'generated', file, previewUrl, renderedTitle, renderedAuthor });
  };

  const clearExistingCover = (): void => {
    revokeCurrentPreview();
    setPendingCover({ kind: 'cleared' });
  };

  const resetToUnchanged = (): void => {
    revokeCurrentPreview();
    setPendingCover({ kind: 'unchanged' });
  };

  return {
    pendingCover,
    setCroppedFile,
    setGeneratedFile,
    clearExistingCover,
    resetToUnchanged,
  };
};

export interface WorkCoverWorkbenchProps {
  readonly title: string;
  readonly author: string;
  readonly existingCoverUrl?: string | null;
  readonly pendingCover: PendingCoverState;
  readonly uploadProgress: UploadProgress | null;
  readonly isSubmitting: boolean;
  readonly submitActionLabel?: string;
  readonly onSelectCroppedFile: (file: File) => void;
  readonly onSelectGeneratedFile: (
    file: File,
    renderedTitle: string,
    renderedAuthor: string,
  ) => void;
  readonly onClearCover: () => void;
  readonly onResetCover: () => void;
  readonly onAbortUpload?: () => void;
}

const resolveStatusCaption = (
  pendingCover: PendingCoverState,
  existingCoverUrl: string | null,
  submitActionLabel: string,
): string => {
  if (pendingCover.kind === 'cropped') {
    return `已暂存裁剪封面，将在点击${submitActionLabel}时上传`;
  }
  if (pendingCover.kind === 'generated') {
    return `已生成默认 WebP 封面，改书名或作者自动重绘，将在点击${submitActionLabel}时上传`;
  }
  if (pendingCover.kind === 'cleared') {
    return `已标记清除封面，点击${submitActionLabel}后生效`;
  }
  if (existingCoverUrl !== null) {
    return '使用已有封面';
  }
  return `暂未设置封面（278:400，选图或生成后将在点击${submitActionLabel}时上传）`;
};

export const WorkCoverWorkbench = ({
  title,
  author,
  existingCoverUrl = null,
  pendingCover,
  uploadProgress,
  isSubmitting,
  submitActionLabel = '保存',
  onSelectCroppedFile,
  onSelectGeneratedFile,
  onClearCover,
  onResetCover,
  onAbortUpload,
}: WorkCoverWorkbenchProps) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const [activeGeneration, setActiveGeneration] = useState<{
    readonly seq: number;
    readonly title: string;
    readonly author: string;
  } | null>(null);

  const {
    cropDialogOpen,
    cropSourceUrl,
    sourceFileName,
    selectFile: openCropDialog,
    cancelCrop: closeCropDialog,
  } = useCoverCrop();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  const cancelPendingGeneration = (): void => {
    requestSeqRef.current += 1;
    setActiveGeneration(null);
  };

  const trimmedTitle = title.trim();
  const trimmedAuthor = author.trim();
  const renderedTitle = pendingCover.kind === 'generated' ? pendingCover.renderedTitle : null;
  const renderedAuthor = pendingCover.kind === 'generated' ? pendingCover.renderedAuthor : null;

  const isGenerating =
    activeGeneration !== null &&
    !isSubmitting &&
    (pendingCover.kind !== 'generated' ||
      (activeGeneration.title === trimmedTitle && activeGeneration.author === trimmedAuthor));

  const runGenerateDefaultCover = async (
    nextTitle: string,
    nextAuthor: string,
    notifyError: boolean,
  ): Promise<void> => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setActiveGeneration({ seq, title: nextTitle, author: nextAuthor });
    let generatedFile: File | null = null;
    try {
      generatedFile = await generateDefaultCoverFile({
        author: nextAuthor,
        title: nextTitle,
      });
    } catch (error: unknown) {
      if (mountedRef.current && seq === requestSeqRef.current && notifyError) {
        toast.danger(error instanceof Error ? error.message : '默认封面生成失败，请稍后重试');
      }
    }
    if (!mountedRef.current) {
      return;
    }
    setActiveGeneration((prev) => (prev?.seq === seq ? null : prev));
    if (generatedFile !== null && seq === requestSeqRef.current) {
      onSelectGeneratedFile(generatedFile, nextTitle, nextAuthor);
    }
  };

  const runGenerateRef = useRef(runGenerateDefaultCover);
  useEffect(() => {
    runGenerateRef.current = runGenerateDefaultCover;
  });

  useEffect(() => {
    if (isSubmitting || pendingCover.kind !== 'generated') {
      requestSeqRef.current += 1;
      return undefined;
    }
    if (renderedTitle === trimmedTitle && renderedAuthor === trimmedAuthor) {
      requestSeqRef.current += 1;
      return undefined;
    }
    const timer = setTimeout(() => {
      void runGenerateRef.current(trimmedTitle, trimmedAuthor, false);
    }, AUTO_REDRAW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      requestSeqRef.current += 1;
    };
  }, [isSubmitting, pendingCover.kind, renderedAuthor, renderedTitle, trimmedAuthor, trimmedTitle]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (file === null) {
      return;
    }
    openCropDialog(file);
  };

  const displayCoverUrl =
    pendingCover.kind === 'cropped' || pendingCover.kind === 'generated'
      ? pendingCover.previewUrl
      : pendingCover.kind === 'cleared'
        ? null
        : existingCoverUrl;

  const hasLocalStagedCover = pendingCover.kind === 'cropped' || pendingCover.kind === 'generated';
  const caption = resolveStatusCaption(pendingCover, existingCoverUrl, submitActionLabel);

  return (
    <div className="flex flex-col gap-4">
      <div className="mx-auto w-full max-w-59">
        <WorkCover alt={trimmedTitle || '作品封面预览'} size="fluid" src={displayCoverUrl} />
      </div>

      <p className="text-center text-xs/relaxed text-muted">{caption}</p>

      {uploadProgress !== null ? (
        <div
          className="
            flex flex-col gap-2 rounded-xl border border-separator bg-surface-secondary/50 p-3
          "
        >
          <ProgressBar
            aria-label="作品封面上传进度"
            color="accent"
            size="sm"
            value={uploadProgress.percent}
          >
            <Label className="text-xs text-muted">正在上传封面（{uploadProgress.speed}）</Label>
            <ProgressBar.Output className="text-xs tabular-nums" />
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          {onAbortUpload !== undefined ? (
            <Button
              className="self-end"
              size="sm"
              type="button"
              variant="tertiary"
              onPress={onAbortUpload}
            >
              <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              取消上传
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <input
          ref={fileInputRef}
          accept={ADMIN_ASSET_ACCEPT}
          aria-label="选择作品封面"
          className="hidden"
          type="file"
          onChange={handleFileChange}
        />

        <Button
          fullWidth
          isDisabled={isSubmitting || isGenerating}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => fileInputRef.current?.click()}
        >
          <ImagePlus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          {displayCoverUrl !== null ? '更换并裁剪封面' : '上传并裁剪封面'}
        </Button>

        <Button
          fullWidth
          isDisabled={isSubmitting}
          isPending={isGenerating}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => void runGenerateDefaultCover(trimmedTitle, trimmedAuthor, true)}
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>绘制默认封面…</span>
              </>
            ) : (
              <>
                <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <span>
                  {pendingCover.kind === 'generated' ? '重新生成默认封面' : '一键生成默认封面'}
                </span>
              </>
            )
          }
        </Button>

        {hasLocalStagedCover ? (
          <div className="flex items-center gap-2">
            <Button
              className="flex-1"
              isDisabled={isSubmitting}
              size="sm"
              type="button"
              variant="tertiary"
              onPress={() => {
                cancelPendingGeneration();
                onResetCover();
              }}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              {existingCoverUrl !== null ? '恢复已有封面' : '清空暂存封面'}
            </Button>
            {existingCoverUrl !== null ? (
              <Button
                className="flex-1"
                isDisabled={isSubmitting}
                size="sm"
                type="button"
                variant="tertiary"
                onPress={() => {
                  cancelPendingGeneration();
                  onClearCover();
                }}
              >
                <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                清除封面
              </Button>
            ) : null}
          </div>
        ) : existingCoverUrl !== null ? (
          pendingCover.kind === 'cleared' ? (
            <Button
              fullWidth
              isDisabled={isSubmitting}
              size="sm"
              type="button"
              variant="tertiary"
              onPress={() => {
                cancelPendingGeneration();
                onResetCover();
              }}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              恢复已有封面
            </Button>
          ) : (
            <Button
              fullWidth
              isDisabled={isSubmitting}
              size="sm"
              type="button"
              variant="tertiary"
              onPress={() => {
                cancelPendingGeneration();
                onClearCover();
              }}
            >
              <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              清除封面
            </Button>
          )
        ) : null}
      </div>

      <CoverCropDialog
        aspect={WORK_COVER_ASPECT_RATIO}
        cropShape="rect"
        fileName={sourceFileName}
        imageSrc={cropSourceUrl}
        open={cropDialogOpen}
        title="裁剪作品封面（278:400）"
        onCancel={closeCropDialog}
        onConfirm={(croppedFile) => {
          cancelPendingGeneration();
          closeCropDialog();
          onSelectCroppedFile(croppedFile);
        }}
      />
    </div>
  );
};
