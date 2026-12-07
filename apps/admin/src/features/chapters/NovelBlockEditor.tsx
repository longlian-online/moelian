import { Button, TextArea } from '@heroui/react';
import { ArrowDown, ArrowUp, ImageOff, Lock, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';

import { moveArrayItem } from '@/lib/dnd';
import type { AdminChapterPreviewNovelBlock } from '@moelian/contracts/admin';
import { countNovelWords, NOVEL_IMAGE_NAME_PATTERN } from '@moelian/contracts/common';
import type { NovelIndexBlock } from '@moelian/contracts/common';
import { extractFileStem, validateNovelIndexBlocks } from '@moelian/upload-engine/core';

export type NovelEditableBlock =
  | { readonly id: string; readonly type: 'text'; readonly content: string }
  | {
      readonly id: string;
      readonly type: 'img';
      readonly imageKey: string;
      readonly previewUrl: string | null;
    };

export interface NovelBlockEditorProps {
  readonly items: ReadonlyArray<NovelEditableBlock>;
  readonly isDirty: boolean;
  readonly isDisabled?: boolean;
  readonly onChange: (nextItems: ReadonlyArray<NovelEditableBlock>) => void;
}

export interface PreviewBlocksBuildResult {
  readonly items: Array<NovelEditableBlock>;
  readonly unresolvedImageCount: number;
}

export type NovelBlocksValidationResult =
  | {
      readonly ok: true;
      readonly blocks: Array<NovelIndexBlock>;
      readonly wordCount: number;
      readonly byteLength: number;
    }
  | { readonly ok: false; readonly message: string };

const resolveFallbackImageKey = (rawUrl: string): string | null => {
  try {
    const pathname = new URL(rawUrl, 'https://moelian.invalid').pathname;
    const lastSegment = pathname.split('/').findLast((segment) => segment.length > 0);
    if (lastSegment === undefined) {
      return null;
    }
    const stem = extractFileStem(decodeURIComponent(lastSegment));
    return NOVEL_IMAGE_NAME_PATTERN.test(stem) ? stem : null;
  } catch {
    return null;
  }
};

export const areEditableBlocksEqual = (
  left: ReadonlyArray<NovelEditableBlock>,
  right: ReadonlyArray<NovelEditableBlock>,
): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined || a.type !== b.type) {
      return false;
    }
    if (a.type === 'text' && b.type === 'text' && a.content !== b.content) {
      return false;
    }
    if (a.type === 'img' && b.type === 'img' && a.imageKey !== b.imageKey) {
      return false;
    }
  }
  return true;
};

export const buildEditableBlocksFromPreview = (
  blocks: ReadonlyArray<AdminChapterPreviewNovelBlock>,
  keyPrefix = 'preview',
): PreviewBlocksBuildResult => {
  const items: Array<NovelEditableBlock> = [];
  let unresolvedImageCount = 0;

  blocks.forEach((block, index) => {
    const id = `${keyPrefix}-${index}`;
    if (block.type === 'text') {
      items.push({ id, type: 'text', content: block.content });
      return;
    }
    const resolvedKey =
      block.imageKey !== undefined && NOVEL_IMAGE_NAME_PATTERN.test(block.imageKey)
        ? block.imageKey
        : resolveFallbackImageKey(block.url);
    if (resolvedKey === null) {
      unresolvedImageCount += 1;
      return;
    }
    items.push({
      id,
      type: 'img',
      imageKey: resolvedKey,
      previewUrl: block.url,
    });
  });

  return { items, unresolvedImageCount };
};

export const toNovelIndexBlocks = (
  items: ReadonlyArray<NovelEditableBlock>,
): Array<NovelIndexBlock> =>
  items.map((item) =>
    item.type === 'text'
      ? { type: 'text', content: item.content }
      : { type: 'img', url: item.imageKey },
  );

export const validateEditableNovelBlocks = (
  items: ReadonlyArray<NovelEditableBlock>,
): NovelBlocksValidationResult => {
  const blocks = toNovelIndexBlocks(items);
  const availableImageStems = new Set(
    items.filter((item) => item.type === 'img').map((item) => item.imageKey),
  );
  const result = validateNovelIndexBlocks(blocks, availableImageStems);
  if (!result.valid) {
    return { ok: false, message: result.message };
  }
  return {
    ok: true,
    blocks: [...result.blocks],
    wordCount: result.wordCount,
    byteLength: result.byteLength,
  };
};

const NovelImageThumbnail = ({
  previewUrl,
  imageKey,
}: {
  readonly previewUrl: string | null;
  readonly imageKey: string;
}) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (previewUrl === null || failedSrc === previewUrl) {
    return (
      <div
        className="
          flex size-16 shrink-0 items-center justify-center rounded-lg border border-border/70
          bg-surface-secondary text-muted
        "
      >
        <ImageOff aria-hidden="true" className="size-4 opacity-75" strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <img
      alt={`插图 ${imageKey}`}
      className="
        size-16 shrink-0 rounded-lg border border-border/70 bg-surface-secondary object-cover
      "
      decoding="async"
      loading="lazy"
      src={previewUrl}
      onError={() => setFailedSrc(previewUrl)}
    />
  );
};

export const NovelBlockEditor = ({
  items,
  isDirty,
  isDisabled = false,
  onChange,
}: NovelBlockEditorProps) => {
  const newBlockSeqRef = useRef(0);

  const indexBlocks = toNovelIndexBlocks(items);
  const wordCount = countNovelWords(indexBlocks);
  const textBlockCount = items.filter((item) => item.type === 'text').length;
  const imageBlockCount = items.length - textBlockCount;
  const canDelete = items.length > 1;

  const createNextBlockId = (): string => {
    newBlockSeqRef.current += 1;
    return `novel-new-${newBlockSeqRef.current}`;
  };

  const handleTextChange = (blockId: string, content: string): void => {
    onChange(
      items.map((item) =>
        item.id === blockId && item.type === 'text' ? { ...item, content } : item,
      ),
    );
  };

  const handleMove = (fromIndex: number, toIndex: number): void => {
    onChange(moveArrayItem(items, fromIndex, toIndex));
  };

  const handleInsertAfter = (index: number): void => {
    const next = [...items];
    next.splice(index + 1, 0, { id: createNextBlockId(), type: 'text', content: '' });
    onChange(next);
  };

  const handleRemove = (index: number): void => {
    if (!canDelete) {
      return;
    }
    onChange(items.filter((_item, idx) => idx !== index));
  };

  const handleAppendParagraph = (): void => {
    onChange([...items, { id: createNextBlockId(), type: 'text', content: '' }]);
  };

  return (
    <div className="flex flex-col gap-3" data-testid="novel-block-editor">
      <div
        className="
          flex flex-wrap items-center justify-between gap-2 rounded-xl border border-separator
          bg-surface-secondary/50 px-3.5 py-2.5 text-xs
        "
      >
        <div className="flex flex-wrap items-center gap-3 text-muted tabular-nums">
          <span>文本段 {textBlockCount}</span>
          <span>插图 {imageBlockCount}</span>
          <span className="font-medium text-foreground" data-testid="novel-editor-word-count">
            共 {wordCount.toLocaleString('zh-CN')} 字
          </span>
        </div>

        {isDirty ? (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning">
            有未保存修改
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        {items.map((item, index) => (
          <div
            key={item.id}
            className="flex flex-col gap-2 rounded-xl border border-separator bg-surface p-3"
            data-testid={`novel-block-${index}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-2xs font-medium text-muted tabular-nums">
                {item.type === 'text' ? `段落 #${index + 1}` : `插图 #${index + 1}`}
              </span>

              <div className="flex items-center gap-1">
                <Button
                  aria-label={`上移第 ${index + 1} 块`}
                  isDisabled={isDisabled || index === 0}
                  isIconOnly
                  size="sm"
                  type="button"
                  variant="ghost"
                  onPress={() => handleMove(index, index - 1)}
                >
                  <ArrowUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                </Button>
                <Button
                  aria-label={`下移第 ${index + 1} 块`}
                  isDisabled={isDisabled || index === items.length - 1}
                  isIconOnly
                  size="sm"
                  type="button"
                  variant="ghost"
                  onPress={() => handleMove(index, index + 1)}
                >
                  <ArrowDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                </Button>
                <Button
                  aria-label={`在第 ${index + 1} 块下方插入段落`}
                  isDisabled={isDisabled}
                  size="sm"
                  type="button"
                  variant="ghost"
                  onPress={() => handleInsertAfter(index)}
                >
                  <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  下方插段
                </Button>
                <Button
                  aria-label={
                    item.type === 'img' ? `移除插图 ${item.imageKey}` : `删除第 ${index + 1} 块`
                  }
                  isDisabled={isDisabled || !canDelete}
                  size="sm"
                  type="button"
                  variant="ghost"
                  onPress={() => handleRemove(index)}
                >
                  <Trash2 aria-hidden="true" className="size-3.5 text-danger" strokeWidth={1.75} />
                  {item.type === 'img' ? '移除插图' : '删除'}
                </Button>
              </div>
            </div>

            {item.type === 'text' ? (
              <TextArea
                aria-label={`第 ${index + 1} 段正文`}
                disabled={isDisabled}
                fullWidth
                placeholder="请输入正文段落内容…"
                rows={3}
                value={item.content}
                variant="secondary"
                onChange={(event) => handleTextChange(item.id, event.target.value)}
              />
            ) : (
              <div className="flex items-center gap-3 rounded-lg bg-surface-secondary/45 p-2.5">
                <NovelImageThumbnail imageKey={item.imageKey} previewUrl={item.previewUrl} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span
                    className="
                      inline-flex w-fit items-center gap-1 rounded-full bg-surface px-2 py-0.5
                      font-mono text-2xs font-medium text-foreground
                    "
                  >
                    <Lock aria-hidden="true" className="size-3 text-muted" strokeWidth={1.75} />
                    插图 · {item.imageKey}
                  </span>
                  <p className="text-2xs text-muted">
                    插图标识已锁定以保障阅读端显示，如需更换图片请使用「替换内容」。
                  </p>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      <Button
        isDisabled={isDisabled}
        size="sm"
        type="button"
        variant="secondary"
        onPress={handleAppendParagraph}
      >
        <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        追加新段落
      </Button>
    </div>
  );
};
