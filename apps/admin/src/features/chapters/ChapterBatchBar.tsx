import { Button } from '@heroui/react';
import { EyeOff, Sparkles, Trash2, X } from 'lucide-react';

import { MotionFloatBar } from '@/components/motion/MotionFloatBar';

export type ChapterBatchAction = 'publish' | 'unpublish' | 'delete';

export interface ChapterBatchBarProps {
  readonly selectedCount: number;
  readonly pendingAction: ChapterBatchAction | null;
  readonly onBatchPublish: () => void;
  readonly onBatchUnpublish: () => void;
  readonly onBatchDelete: () => void;
  readonly onClearSelection: () => void;
}

export const ChapterBatchBar = ({
  selectedCount,
  pendingAction,
  onBatchPublish,
  onBatchUnpublish,
  onBatchDelete,
  onClearSelection,
}: ChapterBatchBarProps) => {
  const isBusy = pendingAction !== null;

  return (
    <div className="pointer-events-none sticky bottom-4 z-10 flex h-0 items-end justify-center">
      <MotionFloatBar
        className="
          pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl border border-border
          bg-surface/95 px-4 py-2.5 shadow-lg backdrop-blur-md
        "
        testId="chapter-batch-bar"
        visible={selectedCount > 0}
      >
        <span className="mr-1 text-xs font-medium text-foreground tabular-nums">
          已选 <strong className="text-accent">{selectedCount}</strong> 话
        </span>

        <Button
          isDisabled={isBusy && pendingAction !== 'publish'}
          isPending={pendingAction === 'publish'}
          size="sm"
          type="button"
          variant="primary"
          onPress={onBatchPublish}
        >
          <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          批量发布
        </Button>

        <Button
          isDisabled={isBusy && pendingAction !== 'unpublish'}
          isPending={pendingAction === 'unpublish'}
          size="sm"
          type="button"
          variant="secondary"
          onPress={onBatchUnpublish}
        >
          <EyeOff aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          批量下架
        </Button>

        <Button
          isDisabled={isBusy && pendingAction !== 'delete'}
          isPending={pendingAction === 'delete'}
          size="sm"
          type="button"
          variant="danger"
          onPress={onBatchDelete}
        >
          <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          批量删除
        </Button>

        <Button
          isDisabled={isBusy}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={onClearSelection}
        >
          <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          取消选择
        </Button>
      </MotionFloatBar>
    </div>
  );
};
