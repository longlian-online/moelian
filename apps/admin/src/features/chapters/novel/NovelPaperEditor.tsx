import { Button } from '@heroui/react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { cn } from '@/lib/tv';

import {
  areEditableBlocksEqual,
  buildNovelPaperSegments,
  replacePaperTextRun,
} from './novel-blocks';
import type { NovelEditableBlock, NovelPaperTextRunSegment } from './novel-blocks';
import { NovelImageThumbnail } from './NovelEditorChrome';

export interface NovelPaperEditorProps {
  items: Array<NovelEditableBlock>;
  isDisabled: boolean;
  canDelete: boolean;
  createNextBlockId: () => string;
  onChange: (nextItems: Array<NovelEditableBlock>) => void;
  onRemoveImage: (index: number) => void;
  onAppendParagraph: () => void;
}

interface PaperDraftSnapshot {
  syncedItems: Array<NovelEditableBlock>;
  textsByRunKey: Record<string, string>;
}

const PAPER_TEXT_BASE_CLASS =
  'w-full py-2 font-sans text-base/8 wrap-break-word whitespace-pre-wrap';

export const NovelPaperEditor = ({
  items,
  isDisabled,
  canDelete,
  createNextBlockId,
  onChange,
  onRemoveImage,
  onAppendParagraph,
}: NovelPaperEditorProps) => {
  const [draftSnapshot, setDraftSnapshot] = useState<PaperDraftSnapshot | null>(null);

  const segments = buildNovelPaperSegments(items);
  const textRunCount = segments.filter((segment) => segment.kind === 'text-run').length;
  const isSingleSheet = segments.length === 1 && textRunCount === 1;

  // 仅当上游 items 与本地上次同步结果等价时保留未落盘换行/空行草稿。
  const activeTexts =
    draftSnapshot !== null && areEditableBlocksEqual(draftSnapshot.syncedItems, items)
      ? draftSnapshot.textsByRunKey
      : {};

  const handleRunTextChange = (segment: NovelPaperTextRunSegment, nextRawText: string): void => {
    const nextItems = replacePaperTextRun(items, segment, nextRawText, createNextBlockId);
    const blocksChanged = !areEditableBlocksEqual(nextItems, items);
    setDraftSnapshot({
      syncedItems: blocksChanged ? nextItems : items,
      textsByRunKey: {
        ...activeTexts,
        [segment.key]: nextRawText,
      },
    });
    if (blocksChanged) {
      onChange(nextItems);
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="novel-paper-editor">
      {segments.map((segment) => {
        if (segment.kind === 'image') {
          return (
            <div
              key={segment.key}
              className="
                flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator
                bg-surface-secondary/45 px-4 py-3
              "
              data-testid={`novel-paper-image-${segment.itemIndex}`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <NovelImageThumbnail imageKey={segment.imageKey} previewUrl={segment.previewUrl} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span
                    className="
                      inline-flex w-fit items-center gap-1 rounded-full bg-surface px-2 py-0.5
                      font-mono text-2xs font-medium text-foreground
                    "
                  >
                    <Lock aria-hidden="true" className="size-3 text-muted" strokeWidth={1.75} />
                    插图 · {segment.imageKey}
                    {segment.width !== undefined && segment.height !== undefined
                      ? ` · ${segment.width}×${segment.height}`
                      : ''}
                  </span>
                  <p className="text-2xs text-muted">
                    插图标识已锁定以保障阅读端显示，如需调整插图顺序可切换至「逐段」模式。
                  </p>
                </div>
              </div>

              <Button
                aria-label={`移除插图 ${segment.imageKey}`}
                isDisabled={isDisabled || !canDelete}
                size="sm"
                type="button"
                variant="ghost"
                onPress={() => onRemoveImage(segment.itemIndex)}
              >
                <Trash2 aria-hidden="true" className="size-3.5 text-danger" strokeWidth={1.75} />
                移除插图
              </Button>
            </div>
          );
        }

        const value = activeTexts[segment.key] ?? segment.text;
        const ariaLabel =
          textRunCount === 1 ? '小说正文稿纸' : `小说正文稿纸（第 ${segment.ordinal} 部分）`;
        const minHeightClass = isSingleSheet ? 'min-h-128' : 'min-h-24';

        return (
          <div key={segment.key} className="w-full">
            {/* 同格镜像层自动撑高，避免长文编辑重算 scrollHeight 引发外层滚动条跳动。 */}
            <div className="grid">
              <div
                aria-hidden="true"
                className={cn(
                  PAPER_TEXT_BASE_CLASS,
                  minHeightClass,
                  'invisible col-start-1 row-start-1 select-none',
                )}
              >
                {`${value}\u200b`}
              </div>
              <textarea
                aria-label={ariaLabel}
                className={cn(
                  PAPER_TEXT_BASE_CLASS,
                  minHeightClass,
                  `
                    col-start-1 row-start-1 resize-none overflow-hidden border-0 bg-transparent
                    text-foreground caret-accent ring-0 outline-none
                    placeholder:text-muted/65
                    disabled:cursor-not-allowed disabled:text-muted disabled:opacity-65
                  `,
                )}
                data-testid={
                  textRunCount === 1
                    ? 'novel-paper-textarea'
                    : `novel-paper-textarea-${segment.ordinal}`
                }
                disabled={isDisabled}
                placeholder="在此直接编辑小说正文，段落之间以空行分隔…"
                spellCheck={false}
                value={value}
                onChange={(event) => handleRunTextChange(segment, event.target.value)}
              />
            </div>
          </div>
        );
      })}

      {textRunCount === 0 ? (
        <Button
          isDisabled={isDisabled}
          size="sm"
          type="button"
          variant="secondary"
          onPress={onAppendParagraph}
        >
          <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          添加正文段落
        </Button>
      ) : null}
    </div>
  );
};
