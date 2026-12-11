import { Skeleton } from '@heroui/react';

import { cn } from '@/lib/tv';
import { useUiStore } from '@/stores/ui.store';

import { NovelEditorHeaderBar } from './NovelEditorChrome';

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

export interface NovelEditorSkeletonProps {
  wordCount?: number | null;
  paragraphCount?: number;
  showSkeleton?: boolean;
  className?: string;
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
