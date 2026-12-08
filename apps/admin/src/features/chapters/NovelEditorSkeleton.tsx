import { Skeleton } from '@heroui/react';
import { FileText, Rows3 } from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useId } from 'react';

import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { cn } from '@/lib/tv';
import { useUiStore } from '@/stores/ui.store';
import type { NovelEditorMode } from '@/stores/ui.store';

const EDITOR_MODE_TABS: ReadonlyArray<{
  readonly value: NovelEditorMode;
  readonly label: string;
  readonly icon: typeof FileText;
}> = [
  { value: 'paper', label: '稿纸', icon: FileText },
  { value: 'blocks', label: '逐段', icon: Rows3 },
];

interface SkeletonLineSpec {
  readonly id: string;
  readonly widthClass: string;
}

interface SkeletonGroupSpec {
  readonly id: string;
  readonly lines: ReadonlyArray<SkeletonLineSpec>;
}

const PAPER_PARAGRAPH_SPECS: ReadonlyArray<SkeletonGroupSpec> = [
  {
    id: 'paper-p1',
    lines: [
      { id: 'p1-1', widthClass: 'w-11/12' },
      { id: 'p1-2', widthClass: 'w-full' },
      { id: 'p1-3', widthClass: 'w-11/12' },
      { id: 'p1-4', widthClass: 'w-2/3' },
    ],
  },
  {
    id: 'paper-p2',
    lines: [
      { id: 'p2-1', widthClass: 'w-full' },
      { id: 'p2-2', widthClass: 'w-11/12' },
      { id: 'p2-3', widthClass: 'w-1/2' },
    ],
  },
  {
    id: 'paper-p3',
    lines: [
      { id: 'p3-1', widthClass: 'w-11/12' },
      { id: 'p3-2', widthClass: 'w-full' },
      { id: 'p3-3', widthClass: 'w-5/6' },
      { id: 'p3-4', widthClass: 'w-3/4' },
    ],
  },
  {
    id: 'paper-p4',
    lines: [
      { id: 'p4-1', widthClass: 'w-full' },
      { id: 'p4-2', widthClass: 'w-11/12' },
      { id: 'p4-3', widthClass: 'w-5/12' },
    ],
  },
];

const BLOCK_CARD_SPECS: ReadonlyArray<SkeletonGroupSpec> = [
  {
    id: 'block-c1',
    lines: [
      { id: 'c1-1', widthClass: 'w-full' },
      { id: 'c1-2', widthClass: 'w-11/12' },
      { id: 'c1-3', widthClass: 'w-2/3' },
    ],
  },
  {
    id: 'block-c2',
    lines: [
      { id: 'c2-1', widthClass: 'w-11/12' },
      { id: 'c2-2', widthClass: 'w-full' },
      { id: 'c2-3', widthClass: 'w-1/2' },
    ],
  },
  {
    id: 'block-c3',
    lines: [
      { id: 'c3-1', widthClass: 'w-full' },
      { id: 'c3-2', widthClass: 'w-5/6' },
      { id: 'c3-3', widthClass: 'w-3/4' },
    ],
  },
  {
    id: 'block-c4',
    lines: [
      { id: 'c4-1', widthClass: 'w-11/12' },
      { id: 'c4-2', widthClass: 'w-full' },
      { id: 'c4-3', widthClass: 'w-7/12' },
    ],
  },
];

export interface NovelEditorHeaderBarProps {
  readonly textBlockCount: number | null;
  readonly imageBlockCount: number | null;
  readonly wordCount: number | null;
  readonly isDirty?: boolean;
  readonly mode: NovelEditorMode;
  readonly onModeChange: (mode: NovelEditorMode) => void;
}

export const NovelEditorHeaderBar = ({
  textBlockCount,
  imageBlockCount,
  wordCount,
  isDirty = false,
  mode,
  onModeChange,
}: NovelEditorHeaderBarProps) => {
  const modeSwitchId = useId();

  return (
    <div
      className="
        flex flex-wrap items-center justify-between gap-2 border-b border-separator/70 pb-3 text-xs
      "
    >
      <div className="flex flex-wrap items-center gap-3 text-muted tabular-nums">
        <span>文本段 {textBlockCount ?? '\u2014'}</span>
        <span>插图 {imageBlockCount ?? '\u2014'}</span>
        <span
          className="font-medium text-foreground"
          data-testid={textBlockCount !== null ? 'novel-editor-word-count' : undefined}
        >
          共 {wordCount !== null ? wordCount.toLocaleString('zh-CN') : '\u2014'} 字
        </span>
        {isDirty ? (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning">
            有未保存修改
          </span>
        ) : null}
      </div>

      <LayoutGroup id={`novel-editor-mode-${modeSwitchId}`}>
        <div
          aria-label="小说编辑模式"
          className="
            inline-flex h-7 shrink-0 items-center rounded-lg border border-border/75
            bg-surface-secondary p-0.5
          "
          role="tablist"
        >
          {EDITOR_MODE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.value;
            return (
              <button
                key={tab.value}
                aria-selected={active}
                className={cn(
                  `
                    relative inline-flex h-full items-center gap-1 rounded-md px-2.5 text-xs
                    font-medium whitespace-nowrap transition-colors duration-state
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                  `,
                  active
                    ? 'text-foreground'
                    : `
                      text-muted
                      hover:text-foreground
                    `,
                )}
                role="tab"
                type="button"
                onClick={() => onModeChange(tab.value)}
              >
                {active ? (
                  <MotionIndicator
                    className="absolute inset-0 rounded-md bg-surface shadow-xs"
                    layoutId={`novel-editor-mode-pill-${modeSwitchId}`}
                  />
                ) : null}
                <span className="relative z-10 inline-flex items-center gap-1">
                  <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </LayoutGroup>
    </div>
  );
};

export interface NovelEditorSkeletonProps {
  readonly wordCount?: number | null;
  readonly paragraphCount?: number;
  readonly showSkeleton?: boolean;
  readonly className?: string;
}

export const NovelEditorSkeleton = ({
  wordCount = null,
  paragraphCount = 4,
  showSkeleton = true,
  className,
}: NovelEditorSkeletonProps) => {
  const editorMode = useUiStore((state) => state.novelEditorMode);
  const setEditorMode = useUiStore((state) => state.setNovelEditorMode);
  const clampedCount = Math.max(1, Math.min(paragraphCount, PAPER_PARAGRAPH_SPECS.length));

  return (
    <div className={cn('flex flex-col gap-4', className)} data-testid="novel-editor-loading">
      <NovelEditorHeaderBar
        imageBlockCount={null}
        mode={editorMode}
        textBlockCount={null}
        wordCount={wordCount}
        onModeChange={setEditorMode}
      />

      {showSkeleton ? (
        editorMode === 'paper' ? (
          <output
            aria-busy="true"
            aria-label="正在加载小说正文"
            className="studio-skeleton-group flex min-h-96 flex-col gap-8 py-2 studio-fade-in"
            data-testid="novel-editor-skeleton-paper"
          >
            {PAPER_PARAGRAPH_SPECS.slice(0, clampedCount).map((paragraph) => (
              <div key={paragraph.id} className="flex flex-col gap-4.5">
                {paragraph.lines.map((line) => (
                  <Skeleton key={line.id} className={cn('h-3.5 rounded-sm', line.widthClass)} />
                ))}
              </div>
            ))}
          </output>
        ) : (
          <output
            aria-busy="true"
            aria-label="正在加载小说段落"
            className="studio-skeleton-group flex min-h-96 flex-col gap-3 studio-fade-in"
            data-testid="novel-editor-skeleton-blocks"
          >
            {BLOCK_CARD_SPECS.slice(0, clampedCount).map((block) => (
              <div
                key={block.id}
                className="flex flex-col gap-2 rounded-xl border border-separator bg-surface p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <Skeleton className="h-3.5 w-14 rounded-sm" />
                  <div className="flex items-center gap-1.5">
                    <Skeleton className="size-6 rounded-md" />
                    <Skeleton className="size-6 rounded-md" />
                    <Skeleton className="h-6 w-16 rounded-md" />
                    <Skeleton className="h-6 w-12 rounded-md" />
                  </div>
                </div>
                <div className="flex flex-col gap-2.5 rounded-lg bg-surface-secondary/50 p-3">
                  {block.lines.map((line) => (
                    <Skeleton key={line.id} className={cn('h-3.5 rounded-sm', line.widthClass)} />
                  ))}
                </div>
              </div>
            ))}
          </output>
        )
      ) : (
        <output
          aria-busy="true"
          aria-label="正在加载小说正文"
          className="block min-h-96"
          data-testid="novel-editor-pending-blank"
        />
      )}
    </div>
  );
};
