import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { Button, Input, Modal, Spinner, Switch, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { AlertTriangle, ArrowDown, ArrowUp, GripVertical, Rocket, Sparkles } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { formatAdminUploadError } from '@/features/upload/engine';
import { moveArrayItem, resolveSortableMove } from '@/lib/dnd';
import { isSessionInvalidatedError, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { useDialogOpenSession } from '@/lib/ui-hooks';
import type {
  AdminStagingUnitBatchPromoteOutput,
  AdminStagingUnitListItem,
} from '@moelian/contracts/admin';
import { PublishStatus, StagingUnitStatus, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { ContentType } from '@moelian/contracts/common';

import { formatStagingUnitSize, invalidateStagingCaches } from './staging-helpers';

export interface BatchPromoteRequest {
  readonly workId: number;
  readonly workTitle: string;
  readonly workStatus?: PublishStatus;
  readonly units: ReadonlyArray<AdminStagingUnitListItem>;
}

export interface BatchPromoteDialogProps {
  readonly request: BatchPromoteRequest | null;
  readonly onClose: () => void;
  readonly onInspectUnit?: (unitId: string) => void;
  readonly onPromoted: (result: AdminStagingUnitBatchPromoteOutput) => void;
}

interface EditablePromoteItem {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly contentType: ContentType;
  readonly keptCount: number;
  readonly wordCount: number | null;
  readonly flaggedCount: number;
}

interface SortablePromoteRowProps {
  readonly item: EditablePromoteItem;
  readonly index: number;
  readonly total: number;
  readonly disabled: boolean;
  readonly onTitleChange: (unitId: string, nextTitle: string) => void;
  readonly onMoveTo: (from: number, to: number) => void;
  readonly onInspectUnit?: (unitId: string) => void;
}

const SortablePromoteRow = ({
  item,
  index,
  total,
  disabled,
  onTitleChange,
  onMoveTo,
  onInspectUnit,
}: SortablePromoteRowProps) => {
  const { ref, handleRef, isDragging } = useSortable({
    id: item.id,
    index,
    disabled,
  });

  return (
    <div
      ref={disabled ? undefined : ref}
      className={cn(
        'flex flex-col gap-2 rounded-xl border bg-surface p-2.5 transition-shadow',
        isDragging ? 'z-10 border-accent shadow-md ring-2 ring-accent/30' : 'border-separator',
      )}
      data-testid={`batch-promote-row-${item.id}`}
    >
      <div className="flex items-center gap-2">
        <button
          ref={handleRef}
          aria-label={`拖拽调整第 ${index + 1} 话转正顺序`}
          className="
            inline-flex size-7 shrink-0 cursor-grab items-center justify-center rounded-md
            text-muted
            hover:bg-surface-secondary hover:text-foreground
            focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
            active:cursor-grabbing
            disabled:opacity-35
          "
          disabled={disabled}
          type="button"
        >
          <GripVertical aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </button>

        <span className="w-7 shrink-0 text-center text-xs font-semibold text-muted tabular-nums">
          #{index + 1}
        </span>

        <Input
          aria-label={`第 ${index + 1} 话转正标题`}
          className="h-8 min-w-0 flex-1 text-sm"
          disabled={disabled}
          maxLength={UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH}
          value={item.title}
          variant="secondary"
          onChange={(event) => onTitleChange(item.id, event.target.value)}
        />

        <span className="shrink-0 text-xs text-muted tabular-nums">
          {formatStagingUnitSize(item)}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            aria-label={`上移第 ${index + 1} 话`}
            className="
              inline-flex size-6 items-center justify-center rounded-md text-muted transition-colors
              hover:bg-surface-secondary hover:text-foreground
              focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              disabled:opacity-35
            "
            disabled={disabled || index === 0}
            type="button"
            onClick={() => onMoveTo(index, index - 1)}
          >
            <ArrowUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            aria-label={`下移第 ${index + 1} 话`}
            className="
              inline-flex size-6 items-center justify-center rounded-md text-muted transition-colors
              hover:bg-surface-secondary hover:text-foreground
              focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              disabled:opacity-35
            "
            disabled={disabled || index >= total - 1}
            type="button"
            onClick={() => onMoveTo(index, index + 1)}
          >
            <ArrowDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {item.flaggedCount > 0 ? (
        <div
          className="
            flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft/50 px-2.5
            py-1.5 text-2xs text-warning-soft-foreground
          "
        >
          <span className="inline-flex items-center gap-1 tabular-nums">
            <AlertTriangle
              aria-hidden="true"
              className="size-3.5 text-warning"
              strokeWidth={1.75}
            />
            尚有 {item.flaggedCount} 页疑似汉化组尾页未剔除
          </span>
          {onInspectUnit !== undefined ? (
            <button
              className="
                rounded-xs font-medium text-accent underline-offset-2
                hover:underline
                focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              "
              type="button"
              onClick={() => onInspectUnit(item.id)}
            >
              去画布理图
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

interface BatchPromoteDialogContentProps {
  readonly request: BatchPromoteRequest;
  readonly isSubmitting: boolean;
  readonly onSubmittingChange: (submitting: boolean) => void;
  readonly onClose: () => void;
  readonly onInspectUnit?: (unitId: string) => void;
  readonly onPromoted: (result: AdminStagingUnitBatchPromoteOutput) => void;
}

const BatchPromoteDialogContent = ({
  request,
  isSubmitting,
  onSubmittingChange,
  onClose,
  onInspectUnit,
  onPromoted,
}: BatchPromoteDialogContentProps) => {
  const { workId, workTitle, workStatus, units } = request;
  const initialPromotable: ReadonlyArray<EditablePromoteItem> = units
    .filter((unit) => unit.status === StagingUnitStatus.Ready && unit.targetChapterId === null)
    .map((unit) => ({
      id: unit.id,
      version: unit.version,
      title: unit.title,
      contentType: unit.contentType,
      keptCount: unit.keptCount,
      wordCount: unit.wordCount,
      flaggedCount: unit.flaggedCount,
    }));
  const skippedReplaceCount = units.filter(
    (unit) => unit.status === StagingUnitStatus.Ready && unit.targetChapterId !== null,
  ).length;

  const [items, setItems] = useState<ReadonlyArray<EditablePromoteItem>>(initialPromotable);
  const [autoPublish, setAutoPublish] = useState(false);
  const [publishWork, setPublishWork] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const canPublishWork = workStatus !== PublishStatus.Published;
  const effectivePublishWork = autoPublish && canPublishWork && publishWork;
  const hasEmptyTitle = items.some((item) => item.title.trim().length === 0);

  const handleMoveTo = (from: number, to: number): void => {
    setItems((prev) => moveArrayItem(prev, from, to));
  };

  const handleTitleChange = (unitId: string, nextTitle: string): void => {
    setItems((prev) =>
      prev.map((item) => (item.id === unitId ? { ...item, title: nextTitle } : item)),
    );
    if (submitError !== null) {
      setSubmitError(null);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (isSubmitting || items.length === 0) {
      return;
    }
    if (hasEmptyTitle) {
      setSubmitError('请确保每一话的章节标题都不为空');
      return;
    }
    setSubmitError(null);
    onSubmittingChange(true);

    const { data, error } = await safe(
      orpcClient.admin.stagingUnits.batchPromote({
        body: {
          workId,
          units: items.map((item) => ({
            id: item.id,
            version: item.version,
            title: item.title.trim(),
          })),
          autoPublish,
          publishWork: effectivePublishWork,
        },
      }),
    );
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      setSubmitError(formatAdminUploadError(error, '批量转正失败，请稍后重试'));
      return;
    }

    invalidateStagingCaches(queryClient, workId);
    toast.success(
      autoPublish
        ? `已转正并发布 ${data.promoted.length} 话至《${workTitle}》`
        : `已转正 ${data.promoted.length} 话草稿至《${workTitle}》`,
    );
    onPromoted(data);
    onClose();
  };

  return (
    <>
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header className="flex items-start gap-3 border-b border-separator pb-3">
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <Rocket aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </Modal.Icon>
        <div className="min-w-0 flex-1">
          <Modal.Heading className="truncate">有序批量转正 · 《{workTitle}》</Modal.Heading>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
            共 {items.length} 话将按下方顺序写入正式章节
          </p>
        </div>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-3.5">
          {skippedReplaceCount > 0 ? (
            <div
              className="
                flex items-center gap-2 rounded-xl border border-warning/30 bg-warning-soft/50 px-3
                py-2 text-xs text-warning-soft-foreground
              "
              data-testid="batch-promote-skipped-replace"
            >
              <AlertTriangle
                aria-hidden="true"
                className="size-4 shrink-0 text-warning"
                strokeWidth={1.75}
              />
              <span className="tabular-nums">
                已自动跳过 {skippedReplaceCount} 话「单章替换」暂存项，请点击该话单独执行替换转正。
              </span>
            </div>
          ) : null}

          {items.length === 0 ? (
            <div
              className="
                rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted
              "
            >
              当前没有可批量新建章节的就绪暂存单元。
            </div>
          ) : (
            <DragDropProvider
              onDragEnd={(event) => {
                if (isSubmitting) {
                  return;
                }
                const moved = resolveSortableMove(event);
                if (moved !== null) {
                  handleMoveTo(moved.from, moved.to);
                }
              }}
            >
              <div className="flex flex-col gap-2">
                {items.map((item, index) => (
                  <SortablePromoteRow
                    key={item.id}
                    disabled={isSubmitting}
                    index={index}
                    item={item}
                    total={items.length}
                    onInspectUnit={
                      onInspectUnit !== undefined
                        ? (unitId) => {
                            onClose();
                            onInspectUnit(unitId);
                          }
                        : undefined
                    }
                    onMoveTo={handleMoveTo}
                    onTitleChange={handleTitleChange}
                  />
                ))}
              </div>
            </DragDropProvider>
          )}

          <div
            className="
              flex flex-col gap-2.5 rounded-xl border border-separator bg-surface-secondary/35 p-3.5
            "
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">入库发布选项</span>
              <StatusBadge tone={autoPublish ? 'success' : 'neutral'}>
                {autoPublish ? '转正即发布' : '入库为草稿'}
              </StatusBadge>
            </div>

            <Switch
              isDisabled={isSubmitting}
              isSelected={autoPublish}
              size="sm"
              onChange={(selected) => {
                setAutoPublish(selected);
                if (!selected) {
                  setPublishWork(false);
                }
              }}
            >
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <span className="text-xs text-foreground">转正后立即发布所选章节</span>
              </Switch.Content>
            </Switch>

            {canPublishWork ? (
              <Switch
                isDisabled={isSubmitting || !autoPublish}
                isSelected={effectivePublishWork}
                size="sm"
                onChange={setPublishWork}
              >
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <span className="text-xs text-foreground">若作品为草稿则同步上架作品</span>
                </Switch.Content>
              </Switch>
            ) : null}
          </div>

          {submitError !== null ? <FormAlertBanner message={submitError} /> : null}
        </div>
      </Modal.Body>

      <Modal.Footer className="border-t border-separator pt-3">
        <Button
          isDisabled={isSubmitting}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={onClose}
        >
          取消
        </Button>
        <Button
          isDisabled={items.length === 0 || hasEmptyTitle}
          isPending={isSubmitting}
          size="sm"
          type="button"
          variant="primary"
          onPress={() => void handleSubmit()}
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>转正入库中…</span>
              </>
            ) : (
              <>
                <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <span>确认批量转正（{items.length} 话）</span>
              </>
            )
          }
        </Button>
      </Modal.Footer>
    </>
  );
};

export const BatchPromoteDialog = ({
  request,
  onClose,
  onInspectUnit,
  onPromoted,
}: BatchPromoteDialogProps) => {
  const [cachedRequest, setCachedRequest] = useState<BatchPromoteRequest | null>(request);
  const [submittingSession, setSubmittingSession] = useState<number | null>(null);
  if (request !== null && request !== cachedRequest) {
    setCachedRequest(request);
  }

  const isOpen = request !== null;
  const openSession = useDialogOpenSession(isOpen);
  const displayRequest = request ?? cachedRequest;
  const isSubmitting = isOpen && submittingSession === openSession;

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen && !isSubmitting) {
      onClose();
    }
  };

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={isOpen}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            flex max-h-[88dvh] flex-col
            sm:max-w-170
          "
          data-testid="batch-promote-dialog"
        >
          {displayRequest !== null ? (
            <BatchPromoteDialogContent
              key={openSession}
              isSubmitting={isSubmitting}
              request={displayRequest}
              onClose={onClose}
              onInspectUnit={onInspectUnit}
              onPromoted={onPromoted}
              onSubmittingChange={(submitting) =>
                setSubmittingSession((prev) =>
                  submitting ? openSession : prev === openSession ? null : prev,
                )
              }
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
