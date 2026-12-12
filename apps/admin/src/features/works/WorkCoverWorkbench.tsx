import { Button, Spinner, toast } from '@heroui/react';
import { ImagePlus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';

import { WorkCover } from '@/components/WorkCover';
import { CoverCropDialog } from '@/features/media/CoverCropDialog';
import { MEDIA_PRESETS } from '@/features/media/media-presets';
import { MediaUploadProgress } from '@/features/media/MediaUploadProgress';
import { cn } from '@/lib/tv';
import { SINGLE_ASSET_ALLOWED_EXTS } from '@moelian/contracts/common';
import { ADMIN_ASSET_ACCEPT } from '@moelian/upload-engine/client';

import { generateDefaultCoverFile } from './cover-canvas';
import type { PendingCoverState, WorkCoverWorkbenchBindings } from './hooks/useWorkFormSubmission';

const AUTO_REDRAW_DEBOUNCE_MS = 300;
const ACCEPTED_COVER_MIMES = new Set(ADMIN_ASSET_ACCEPT.split(','));
const ACCEPTED_COVER_EXTS = new Set<string>(SINGLE_ASSET_ALLOWED_EXTS);

const hasExternalFiles = (event: DragEvent<HTMLElement>): boolean =>
  event.dataTransfer.types.includes('Files') || event.dataTransfer.files.length > 0;

const isAcceptedCoverFile = (file: File): boolean => {
  const mime = file.type.trim().toLowerCase();
  if (mime.length > 0) {
    return ACCEPTED_COVER_MIMES.has(mime);
  }
  const dotIndex = file.name.lastIndexOf('.');
  if (dotIndex === -1) {
    return false;
  }
  return ACCEPTED_COVER_EXTS.has(file.name.slice(dotIndex + 1).toLowerCase());
};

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
  return `暂未设置封面（278:400，支持选图、拖拽或生成，将在点击${submitActionLabel}时上传）`;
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
  onSelectFile,
  onSelectGeneratedFile,
  onClearCover,
  onResetCover,
  onAbortUpload,
}: WorkCoverWorkbenchProps) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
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
  const isUploadDisabled = isSubmitting || isGenerating;
  const caption = resolveStatusCaption(pendingCover, existingCoverUrl, submitActionLabel);

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    if (isUploadDisabled) {
      event.dataTransfer.dropEffect = 'none';
      return;
    }
    event.dataTransfer.dropEffect = 'copy';
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    setIsDraggingOver(false);
    if (!hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    if (isUploadDisabled) {
      return;
    }
    const droppedFiles = [...event.dataTransfer.files];
    if (droppedFiles.length === 0) {
      return;
    }
    const imageFile = droppedFiles.find(isAcceptedCoverFile);
    if (imageFile === undefined) {
      toast.warning('请拖入 WebP、PNG、JPG 或 AVIF 格式的图片');
      return;
    }
    cancelPendingGeneration();
    onSelectFile(imageFile);
  };

  return (
    <div
      className="flex flex-col gap-4"
      data-testid="cover-workbench-dropzone"
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div className="relative mx-auto w-full max-w-59" data-testid="cover-preview-dropzone">
        {displayCoverUrl !== null ? (
          <>
            <WorkCover alt={trimmedTitle || '作品封面预览'} size="fluid" src={displayCoverUrl} />
            {isDraggingOver ? (
              <div
                aria-hidden="true"
                className="
                  pointer-events-none absolute inset-0 flex flex-col items-center justify-center
                  gap-1.5 rounded-lg border-2 border-dashed border-accent bg-surface/85 px-3
                  text-center backdrop-blur-xs
                "
              >
                <ImagePlus className="size-5 text-accent" strokeWidth={1.75} />
                <span className="text-xs font-medium text-foreground">松手裁剪封面</span>
              </div>
            ) : null}
          </>
        ) : (
          <button
            className={cn(
              `
                flex aspect-278/400 w-full cursor-pointer flex-col items-center justify-center gap-2
                rounded-xl border-2 border-dashed px-4 text-center transition-colors duration-state
                focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                disabled:cursor-not-allowed disabled:opacity-60
              `,
              isDraggingOver
                ? 'border-accent bg-accent-soft/30 text-foreground'
                : `
                  border-border bg-surface-secondary/40 text-muted
                  hover:border-accent/60 hover:bg-accent-soft/20 hover:text-foreground
                `,
            )}
            disabled={isUploadDisabled}
            type="button"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus
              aria-hidden="true"
              className={cn(
                'size-6 transition-colors',
                isDraggingOver ? 'text-accent' : 'opacity-70',
              )}
              strokeWidth={1.75}
            />
            <span className="text-xs font-medium text-foreground">
              {isDraggingOver ? '松手裁剪封面' : '拖拽图片到此处'}
            </span>
            {!isDraggingOver ? <span className="text-2xs text-muted">或点击选择封面</span> : null}
          </button>
        )}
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
          className={cn(
            isDraggingOver &&
              'border border-dashed border-accent bg-accent-soft/55 text-accent-soft-foreground',
          )}
          fullWidth
          isDisabled={isUploadDisabled}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => fileInputRef.current?.click()}
        >
          <ImagePlus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          {isDraggingOver
            ? '松手上传并裁剪封面'
            : displayCoverUrl !== null
              ? '更换并裁剪封面'
              : '上传并裁剪封面'}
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
