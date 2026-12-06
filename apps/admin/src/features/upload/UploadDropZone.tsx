import { Button } from '@heroui/react';
import { AlertCircle, CloudUpload, FileUp, FolderUp, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, InputHTMLAttributes } from 'react';

import { cn } from '@/lib/tv';
import { ContentType } from '@moelian/contracts/common';

import { acceptsUploadFile, readDroppedFiles } from './kernel/drop';
import { MANGA_IMAGE_ACCEPT } from './kernel/import';
import type { ImportSource, UploadTask } from './types';
import { isTaskBusyStatus } from './upload-runner';

export interface UploadDropZoneProps {
  readonly task: UploadTask;
  readonly onSelectSources: (sources: Array<ImportSource>, ignoredCount: number) => void;
  readonly onDiscardRecovery: () => void;
}

const FOLDER_INPUT_ATTRS: InputHTMLAttributes<HTMLInputElement> & {
  readonly webkitdirectory?: string;
} = {
  webkitdirectory: '',
};

const extractSourcesFromFileList = (
  files: FileList | null,
  contentType: ContentType,
): { readonly accepted: Array<ImportSource>; readonly ignoredCount: number } => {
  if (files === null || files.length === 0) {
    return { accepted: [], ignoredCount: 0 };
  }
  const accepted: Array<ImportSource> = [];
  let ignoredCount = 0;
  for (const file of files) {
    const name = file.webkitRelativePath || file.name;
    if (acceptsUploadFile(name, contentType)) {
      accepted.push({ name, file });
    } else {
      ignoredCount += 1;
    }
  }
  return { accepted, ignoredCount };
};

export const UploadDropZone = ({
  task,
  onSelectSources,
  onDiscardRecovery,
}: UploadDropZoneProps) => {
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const isBusy = isTaskBusyStatus(task.status);
  const isManga = task.work.contentType === ContentType.Manga;
  const isSingleNovelReplace = !isManga && task.replaceTarget !== null;
  const acceptAttr = isManga ? MANGA_IMAGE_ACCEPT : '.docx';

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const { accepted, ignoredCount } = extractSourcesFromFileList(
      event.currentTarget.files,
      task.work.contentType,
    );
    event.currentTarget.value = '';
    if (accepted.length > 0 || ignoredCount > 0) {
      onSelectSources(accepted, ignoredCount);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setIsDraggingOver(false);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault();
    setIsDraggingOver(false);
    if (isBusy) {
      return;
    }
    const raw = await readDroppedFiles(event.dataTransfer);
    const accepted: Array<ImportSource> = [];
    let ignoredCount = 0;
    for (const source of raw) {
      if (acceptsUploadFile(source.name, task.work.contentType)) {
        accepted.push(source);
      } else {
        ignoredCount += 1;
      }
    }
    if (accepted.length > 0 || ignoredCount > 0) {
      onSelectSources(accepted, ignoredCount);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {task.replaceTarget !== null ? (
        <div
          className="
            flex items-center justify-between gap-2 rounded-xl border border-accent/25
            bg-accent-soft/45 px-3.5 py-2.5 text-xs text-accent-soft-foreground
          "
        >
          <span className="truncate font-medium">
            替换模式 · 目标章节：《{task.replaceTarget.title}》
          </span>
          <span className="shrink-0 opacity-80">保留章节 ID 与阅读记录</span>
        </div>
      ) : null}

      {task.recovery !== null ? (
        <div
          className="
            flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40
            bg-warning/10 px-3.5 py-3 text-xs text-foreground
          "
          data-testid="upload-recovery-banner"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-warning"
              strokeWidth={1.75}
            />
            <div className="min-w-0">
              <p className="font-medium">检测到上次中断的上传批次</p>
              <p className="mt-0.5 text-muted">
                请重新选择原文件继续上传（自动校验 SHA-256 指纹），或放弃恢复以释放章节标题预留。
              </p>
            </div>
          </div>
          <Button
            isDisabled={isBusy}
            size="sm"
            type="button"
            variant="tertiary"
            onPress={onDiscardRecovery}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            放弃恢复
          </Button>
        </div>
      ) : null}

      <div
        className={cn(
          `
            flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-5
            py-6 text-center transition-colors
          `,
          isDraggingOver
            ? 'border-accent bg-accent-soft/35'
            : `
              border-border bg-surface-secondary/45
              hover:border-accent/50
            `,
          isBusy && 'pointer-events-none opacity-60',
        )}
        data-testid="upload-dropzone"
        onDragLeave={handleDragLeave}
        onDragOver={(event) => {
          event.preventDefault();
          if (!isBusy) {
            setIsDraggingOver(true);
          }
        }}
        onDrop={(event) => void handleDrop(event)}
      >
        <div
          className="
            flex size-10 items-center justify-center rounded-xl bg-accent-soft
            text-accent-soft-foreground
          "
        >
          <CloudUpload aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </div>

        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-foreground">
            {isManga
              ? '拖入漫画图片或章节文件夹，或点击下方选择'
              : isSingleNovelReplace
                ? '拖入单个 DOCX 文档以替换目标章节正文'
                : '拖入小说 DOCX 文档或文件夹，支持批量分章'}
          </p>
          <p className="text-xs text-muted">
            {isManga
              ? '支持 PNG / JPG / WebP / BMP / AVIF，单次预处理最多 1000 张、总计 1GB，后台自动择优转 WebP'
              : '支持标准 DOCX（自动提取内嵌插图并统计正文 Unicode 字数），单批最多 100 话'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <input
            ref={fileInputRef}
            accept={acceptAttr}
            aria-label="选择上传文件"
            className="hidden"
            data-testid="upload-file-input"
            multiple={!isSingleNovelReplace}
            type="file"
            onChange={handleFileInputChange}
          />
          <Button
            isDisabled={isBusy}
            size="sm"
            type="button"
            variant="primary"
            onPress={() => fileInputRef.current?.click()}
          >
            <FileUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            选择文件
          </Button>

          {!isSingleNovelReplace ? (
            <>
              <input
                ref={folderInputRef}
                {...FOLDER_INPUT_ATTRS}
                aria-label="选择上传文件夹"
                className="hidden"
                data-testid="upload-folder-input"
                multiple
                type="file"
                onChange={handleFileInputChange}
              />
              <Button
                isDisabled={isBusy}
                size="sm"
                type="button"
                variant="secondary"
                onPress={() => folderInputRef.current?.click()}
              >
                <FolderUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                选择文件夹
              </Button>
            </>
          ) : null}
        </div>

        {task.ignoredCount > 0 ? (
          <p className="text-xs text-muted tabular-nums">
            已自动忽略 {task.ignoredCount} 个不支持格式的文件
          </p>
        ) : null}
      </div>
    </div>
  );
};
