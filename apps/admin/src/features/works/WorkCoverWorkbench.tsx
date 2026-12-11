import { Button, Spinner, toast } from '@heroui/react';
import { ImagePlus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { WorkCover } from '@/components/WorkCover';
import { CoverCropDialog } from '@/features/media/CoverCropDialog';
import { MEDIA_PRESETS } from '@/features/media/media-presets';
import { MediaUploadProgress } from '@/features/media/MediaUploadProgress';
import { ADMIN_ASSET_ACCEPT } from '@moelian/upload-engine/client';

import { generateDefaultCoverFile } from './cover-canvas';
import type { PendingCoverState, WorkCoverWorkbenchBindings } from './hooks/useWorkFormSubmission';

const AUTO_REDRAW_DEBOUNCE_MS = 300;

export interface WorkCoverWorkbenchProps extends WorkCoverWorkbenchBindings {
  title: string;
  author: string;
  existingCoverUrl?: string | null;
  isSubmitting: boolean;
  submitActionLabel?: string;
}

const isGeneratedCover = (
  pendingCover: PendingCoverState,
): pendingCover is Extract<PendingCoverState, { kind: 'staged' }> & {
  meta: { source: 'generated'; renderedTitle: string; renderedAuthor: string };
} => pendingCover.kind === 'staged' && pendingCover.meta?.source === 'generated';

const resolveStatusCaption = (
  pendingCover: PendingCoverState,
  existingCoverUrl: string | null,
  submitActionLabel: string,
): string => {
  if (isGeneratedCover(pendingCover)) {
    return `已生成默认 WebP 封面，改书名或作者自动重绘，将在点击${submitActionLabel}时上传`;
  }
  if (pendingCover.kind === 'staged') {
    return `已暂存裁剪封面，将在点击${submitActionLabel}时上传`;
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
  cropDialogProps,
  isSubmitting,
  submitActionLabel = '保存',
  onFileInputChange,
  onSelectGeneratedFile,
  onClearCover,
  onResetCover,
  onAbortUpload,
}: WorkCoverWorkbenchProps) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const [activeGeneration, setActiveGeneration] = useState<{
    seq: number;
    title: string;
    author: string;
  } | null>(null);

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
  const isGenerated = isGeneratedCover(pendingCover);
  const renderedTitle = isGenerated ? pendingCover.meta.renderedTitle : null;
  const renderedAuthor = isGenerated ? pendingCover.meta.renderedAuthor : null;

  const isGenerating =
    activeGeneration !== null &&
    !isSubmitting &&
    (!isGenerated ||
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
    if (isSubmitting || !isGenerated) {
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
  }, [isGenerated, isSubmitting, renderedAuthor, renderedTitle, trimmedAuthor, trimmedTitle]);

  const displayCoverUrl =
    pendingCover.kind === 'staged'
      ? pendingCover.previewUrl
      : pendingCover.kind === 'cleared'
        ? null
        : existingCoverUrl;

  const hasLocalStagedCover = pendingCover.kind === 'staged';
  const caption = resolveStatusCaption(pendingCover, existingCoverUrl, submitActionLabel);

  return (
    <div className="flex flex-col gap-4">
      <div className="mx-auto w-full max-w-59">
        <WorkCover alt={trimmedTitle || '作品封面预览'} size="fluid" src={displayCoverUrl} />
      </div>

      <p className="text-center text-xs/relaxed text-muted">{caption}</p>

      <MediaUploadProgress
        ariaLabel={MEDIA_PRESETS.workCover.uploadProgressAriaLabel}
        label={MEDIA_PRESETS.workCover.uploadProgressLabel}
        progress={uploadProgress}
        onAbort={onAbortUpload}
      />

      <div className="flex flex-col gap-2">
        <input
          ref={fileInputRef}
          accept={ADMIN_ASSET_ACCEPT}
          aria-label="选择作品封面"
          className="hidden"
          type="file"
          onChange={onFileInputChange}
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
                <span>{isGenerated ? '重新生成默认封面' : '一键生成默认封面'}</span>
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
        {...cropDialogProps}
        onConfirm={(croppedFile) => {
          cancelPendingGeneration();
          cropDialogProps.onConfirm(croppedFile);
        }}
      />
    </div>
  );
};
