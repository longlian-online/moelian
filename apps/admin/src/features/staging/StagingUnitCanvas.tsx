import { Button, Popover, Spinner, Switch, toast, Tooltip } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudUpload,
  ExternalLink,
  Inbox,
  Link2,
  Rocket,
  SlidersHorizontal,
  Trash2,
  User,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { formatAdminUploadError, uploadEngine } from '@/features/upload/engine';
import { CONTENT_TYPE_LABELS } from '@/features/works/work-display';
import { DEFAULT_WORK_STUDIO_SEARCH } from '@/features/works/work-search-params';
import { isSessionInvalidatedError, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { useDelayedPending } from '@/lib/ui-hooks';
import { confirm } from '@/stores/confirm.store';
import type { AdminStagingUnitListItem } from '@moelian/contracts/admin';
import { ContentType, formatSiteDateTime, StagingUnitStatus } from '@moelian/contracts/common';
import type { SuggestedWorkMeta } from '@moelian/contracts/common';
import type { InspectionResult } from '@moelian/upload-engine/client';

import { CloudMangaWorkbench } from './CloudMangaWorkbench';
import { CloudNovelStagingEditor } from './CloudNovelStagingEditor';
import { useCloudGridColumns } from './manga-grid';
import type { QuickCreateWorkRequest } from './QuickCreateWorkDrawer';
import {
  createStagingUnitDetailQueryOptions,
  describeStagingExpiry,
  invalidateStagingCaches,
  isStagingConflictError,
  isStagingExpiredError,
  prefetchStagingUnitDetail,
  STAGING_STATUS_META,
} from './staging-helpers';
import type {
  StagingBindTarget,
  StagingWorkbenchDirtyEvent,
  WorkbenchSaveHandle,
} from './staging-helpers';
import {
  StagingColdLoadingCanvas,
  StagingMangaPendingBody,
  StagingNovelPendingBody,
} from './StagingCanvasSkeleton';
import { WorkClaimPanel } from './WorkClaimPanel';

const NEXT_UNIT_PREFETCH_DELAY_MS = 250;

const isEditableOrDialogEvent = (target: EventTarget | null): boolean => {
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest('input, textarea, select, [role="dialog"]') !== null)
  ) {
    return true;
  }
  return document.querySelector('[role="dialog"]') !== null;
};

export interface StagingUnitCanvasProps {
  readonly activeUnitId: string | null;
  readonly activeUnitSummary?: AdminStagingUnitListItem | null;
  readonly hasQueueItems: boolean;
  readonly prevUnitId: string | null;
  readonly nextUnitId: string | null;
  readonly clusterClaimTargets: ReadonlyArray<StagingBindTarget>;
  readonly clusterSuggestedMeta: SuggestedWorkMeta | null;
  readonly className?: string;
  readonly onDirtyChange: (event: StagingWorkbenchDirtyEvent | null) => void;
  readonly onNavigateUnit: (
    unitId: string | null,
    options?: { readonly skipDirtyConfirm?: boolean },
  ) => Promise<void>;
  readonly onBackToQueue: () => Promise<void>;
  readonly onOpenQuickCreate: (request: QuickCreateWorkRequest) => void;
  readonly onOpenInboxDrop: (initialInspection?: Promise<InspectionResult>) => void;
}

export const StagingUnitCanvas = ({
  activeUnitId,
  activeUnitSummary = null,
  hasQueueItems,
  prevUnitId,
  nextUnitId,
  clusterClaimTargets,
  clusterSuggestedMeta,
  className,
  onDirtyChange,
  onNavigateUnit,
  onBackToQueue,
  onOpenQuickCreate,
  onOpenInboxDrop,
}: StagingUnitCanvasProps) => {
  const [dirtyEvent, setDirtyEvent] = useState<StagingWorkbenchDirtyEvent | null>(null);
  const [claimPanelUnitId, setClaimPanelUnitId] = useState<string | null>(null);
  const [autoPublish, setAutoPublish] = useState(false);
  const [publishWork, setPublishWork] = useState(false);
  const [isPromoting, setIsPromoting] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [isDraggingEmpty, setIsDraggingEmpty] = useState(false);
  const [canvasElement, setCanvasElement] = useState<HTMLElement | null>(null);

  const saveHandleRef = useRef<WorkbenchSaveHandle | null>(null);
  const mangaColumns = useCloudGridColumns(canvasElement);

  const unitQuery = useQuery({
    ...createStagingUnitDetailQueryOptions(activeUnitId ?? ''),
    enabled: activeUnitId !== null,
  });

  const unit = unitQuery.data ?? null;
  const isDetailLoading = activeUnitId !== null && unitQuery.isPending && unit === null;
  const showBodySkeleton = useDelayedPending(isDetailLoading, activeUnitId);
  const isDirty =
    unit !== null &&
    dirtyEvent !== null &&
    dirtyEvent.unitId === unit.id &&
    dirtyEvent.version >= unit.version &&
    dirtyEvent.dirty;
  const isClaimOpen = activeUnitId !== null && claimPanelUnitId === activeUnitId;
  const isActionBusy = isPromoting || isDiscarding || isAdvancing;

  useEffect(() => {
    if (unit === null || nextUnitId === null) {
      return undefined;
    }
    const timer = setTimeout(() => {
      prefetchStagingUnitDetail(queryClient, nextUnitId);
    }, NEXT_UNIT_PREFETCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [nextUnitId, unit]);

  const handleDirtyChange = (event: StagingWorkbenchDirtyEvent): void => {
    setDirtyEvent(event);
    onDirtyChange(event);
  };

  useEffect(() => {
    if (activeUnitId === null) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isActionBusy || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
        return;
      }
      if (isEditableOrDialogEvent(event.target)) {
        return;
      }
      if (event.key === 'ArrowUp' && prevUnitId !== null) {
        event.preventDefault();
        void onNavigateUnit(prevUnitId);
      } else if (event.key === 'ArrowDown' && nextUnitId !== null) {
        event.preventDefault();
        void onNavigateUnit(nextUnitId);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeUnitId, isActionBusy, nextUnitId, onNavigateUnit, prevUnitId]);

  const handleEmptyDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setIsDraggingEmpty(false);
    const pending = uploadEngine.inspect(event.nativeEvent, { mode: 'inbox' });
    onOpenInboxDrop(pending);
  };

  const handleRefreshUnit = async (): Promise<void> => {
    invalidateStagingCaches(queryClient, unit?.workId);
    await unitQuery.refetch();
  };

  const handleSaveAndNext = async (): Promise<void> => {
    if (isActionBusy) {
      return;
    }
    if (isDirty) {
      setIsAdvancing(true);
      const savedVersion = await saveHandleRef.current?.save({
        silentToast: true,
        deferInvalidate: true,
      });
      setIsAdvancing(false);
      if (savedVersion === null || savedVersion === undefined) {
        return;
      }
      invalidateStagingCaches(queryClient, unit.workId);
      toast.success(
        nextUnitId !== null ? '已保存修改并切换至下一话' : '已保存修改，已是当前队列最后一话',
      );
      if (nextUnitId !== null) {
        await onNavigateUnit(nextUnitId, { skipDirtyConfirm: true });
      }
      return;
    }
    if (nextUnitId !== null) {
      await onNavigateUnit(nextUnitId, { skipDirtyConfirm: true });
    } else {
      toast.info('已是当前队列最后一话');
    }
  };

  const handleDiscard = async (): Promise<void> => {
    if (unit === null || isActionBusy) {
      return;
    }
    const confirmed = await confirm({
      title: `放弃暂存话《${unit.title}》？`,
      description: '放弃后该暂存单元将从待整理池移除，关联暂存文件将按回收周期清理。',
      confirmLabel: '确认放弃',
      cancelLabel: '取消',
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }

    setIsDiscarding(true);
    const { error } = await safe(
      orpcClient.admin.stagingUnits.discard({
        params: { id: unit.id },
      }),
    );
    setIsDiscarding(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(formatAdminUploadError(error, '放弃暂存话失败，请稍后重试'));
      return;
    }

    setDirtyEvent(null);
    onDirtyChange(null);
    invalidateStagingCaches(queryClient, unit.workId);
    toast.success(`已放弃《${unit.title}》`);
    await onNavigateUnit(nextUnitId ?? prevUnitId ?? null, { skipDirtyConfirm: true });
  };

  const handlePromote = async (): Promise<void> => {
    if (unit === null || isActionBusy) {
      return;
    }
    if (unit.workId === null) {
      setClaimPanelUnitId(unit.id);
      toast.warning('请先认领或就地新建归属作品后再转正入库');
      return;
    }

    setIsPromoting(true);
    let versionToPromote = unit.version;
    const savedBeforePromote = isDirty;
    if (savedBeforePromote) {
      const savedVersion = await saveHandleRef.current?.save({
        silentToast: true,
        deferInvalidate: true,
      });
      if (savedVersion === null || savedVersion === undefined) {
        setIsPromoting(false);
        return;
      }
      versionToPromote = savedVersion;
    }

    const { data, error } = await safe(
      orpcClient.admin.stagingUnits.promote({
        params: { id: unit.id },
        body: {
          version: versionToPromote,
          workId: unit.workId,
          targetChapterId: unit.targetChapterId,
          autoPublish,
          publishWork: autoPublish ? publishWork : false,
        },
      }),
    );
    setIsPromoting(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(formatAdminUploadError(error, '转正入库失败，请稍后重试'));
      if (savedBeforePromote || isStagingConflictError(error) || isStagingExpiredError(error)) {
        invalidateStagingCaches(queryClient, unit.workId);
      }
      return;
    }

    setDirtyEvent(null);
    onDirtyChange(null);
    invalidateStagingCaches(queryClient, data.workId);
    toast.success(
      unit.targetChapterId !== null
        ? `已替换入库《${data.title}》`
        : autoPublish
          ? `已转正并发布《${data.title}》`
          : `已转正入库为草稿《${data.title}》`,
    );

    if (nextUnitId !== null) {
      await onNavigateUnit(nextUnitId, { skipDirtyConfirm: true });
    }
  };

  if (activeUnitId === null) {
    return (
      <section
        aria-label="全画布编审工作区"
        className={cn(
          'flex min-h-0 flex-1 flex-col items-center justify-center bg-background p-6',
          className,
        )}
        data-testid="staging-unit-canvas-empty"
      >
        {hasQueueItems ? (
          <EmptyState
            description="在左侧收稿队列中点击任意暂存话，即可在此处全画布理图、改字或认领作品。"
            icon={<Inbox aria-hidden="true" className="size-5" strokeWidth={1.5} />}
            title="选择一话开始整理"
          />
        ) : (
          <div
            className={cn(
              `
                flex w-full max-w-lg flex-col items-center justify-center gap-3 rounded-2xl border
                border-dashed px-6 py-12 text-center transition-colors
              `,
              isDraggingEmpty
                ? 'border-accent bg-accent-soft/35'
                : `
                  border-border bg-surface
                  hover:border-accent/50
                `,
            )}
            onDragLeave={(event) => {
              if (
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              ) {
                return;
              }
              setIsDraggingEmpty(false);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setIsDraggingEmpty(true);
            }}
            onDrop={handleEmptyDrop}
          >
            <div
              className="
                flex size-12 items-center justify-center rounded-2xl bg-accent-soft
                text-accent-soft-foreground
              "
            >
              <CloudUpload aria-hidden="true" className="size-6" strokeWidth={1.6} />
            </div>
            <p className="text-base font-semibold text-foreground">收稿整理台当前已清空</p>
            <p className="max-w-sm text-xs/relaxed text-muted">
              直接将汉化组发布合集 ZIP、漫画目录或小说稿件拖放到此处，秒级体检后入暂存区。
            </p>
            <Button
              className="mt-1"
              size="sm"
              type="button"
              variant="primary"
              onPress={() => onOpenInboxDrop()}
            >
              导入发布包
            </Button>
          </div>
        )}
      </section>
    );
  }

  if (isDetailLoading && activeUnitSummary === null) {
    return <StagingColdLoadingCanvas className={className} showBodySkeleton={showBodySkeleton} />;
  }

  if (unitQuery.isError || (unit === null && activeUnitSummary === null)) {
    const expired = isStagingExpiredError(unitQuery.error);
    return (
      <section
        aria-label="全画布编审工作区"
        className={cn(
          'flex min-h-0 flex-1 flex-col items-center justify-center bg-background p-6',
          className,
        )}
        data-testid="staging-unit-canvas-error"
      >
        <ErrorState
          description={
            expired
              ? '该暂存话已超过保存期限或已被清理，请返回队列刷新最新列表。'
              : formatAdminUploadError(unitQuery.error, '加载暂存话详情失败，请稍后重试')
          }
          retryLabel={expired ? '返回并刷新队列' : undefined}
          title={expired ? '该暂存话已过期' : '无法加载暂存话详情'}
          onRetry={
            expired
              ? () => {
                  invalidateStagingCaches(queryClient);
                  void onBackToQueue();
                }
              : () => void unitQuery.refetch()
          }
        />
      </section>
    );
  }

  const headerUnit = unit ?? activeUnitSummary;
  if (headerUnit === null) {
    return null;
  }

  const isReady = headerUnit.status === StagingUnitStatus.Ready;
  const statusMeta = STAGING_STATUS_META[headerUnit.status];
  const expiry = describeStagingExpiry(headerUnit.expiresAt);
  const currentUnitTarget: StagingBindTarget = { id: headerUnit.id, version: headerUnit.version };
  const mergedClusterTargets: ReadonlyArray<StagingBindTarget> =
    headerUnit.workId === null && clusterClaimTargets.length > 0
      ? clusterClaimTargets.map((target) =>
          target.id === headerUnit.id ? currentUnitTarget : target,
        )
      : [];
  const effectiveSuggestedMeta =
    headerUnit.workId === null && clusterSuggestedMeta !== null
      ? clusterSuggestedMeta
      : headerUnit.suggestedMeta;

  const prepareTargetsWithFreshVersion = async (
    selectedUnits: ReadonlyArray<StagingBindTarget>,
  ): Promise<ReadonlyArray<StagingBindTarget> | null> => {
    if (!isDirty) {
      return selectedUnits;
    }
    const savedVersion = await saveHandleRef.current?.save({ silentToast: true });
    if (savedVersion === null || savedVersion === undefined) {
      return null;
    }
    return selectedUnits.map((target) =>
      target.id === headerUnit.id ? { id: target.id, version: savedVersion } : target,
    );
  };

  const handleOpenQuickCreateFromClaim = async (
    selectedUnits: ReadonlyArray<StagingBindTarget>,
  ): Promise<void> => {
    const preparedUnits = await prepareTargetsWithFreshVersion(selectedUnits);
    if (preparedUnits === null) {
      return;
    }
    setClaimPanelUnitId(null);
    onOpenQuickCreate({
      contentType: headerUnit.contentType,
      suggestedMeta: effectiveSuggestedMeta,
      targetUnits: preparedUnits,
    });
  };

  return (
    <section
      ref={setCanvasElement}
      aria-label="全画布编审工作区"
      className={cn('flex min-h-0 flex-1 flex-col overflow-hidden bg-background', className)}
      data-testid={unit !== null ? 'staging-unit-canvas' : 'staging-unit-canvas-loading'}
    >
      <div
        className="
          flex shrink-0 flex-col gap-2.5 border-b border-separator/80 bg-surface/95 px-4 py-3
          sm:px-5
        "
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <Button
              className="lg:hidden"
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => void onBackToQueue()}
            >
              <ArrowLeft aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              返回队列
            </Button>

            <StatusBadge tone="neutral">{CONTENT_TYPE_LABELS[headerUnit.contentType]}</StatusBadge>
            <StatusBadge dot tone={statusMeta.tone}>
              {statusMeta.label}
            </StatusBadge>

            {headerUnit.targetChapterId !== null ? (
              <StatusBadge tone="accent">原位替换章节 #{headerUnit.targetChapterId}</StatusBadge>
            ) : null}

            <Tooltip delay={150}>
              <Tooltip.Trigger
                className={cn(
                  `
                    inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium
                    tabular-nums
                  `,
                  expiry.tone === 'danger'
                    ? 'bg-danger-soft text-danger-soft-foreground'
                    : expiry.tone === 'warning'
                      ? 'bg-warning-soft text-warning-soft-foreground'
                      : 'bg-surface-secondary text-muted',
                )}
                role="presentation"
                tabIndex={-1}
              >
                <Clock aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
                <span>{expiry.label}</span>
              </Tooltip.Trigger>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                <p className="text-xs tabular-nums">
                  过期时间：{formatSiteDateTime(headerUnit.expiresAt)}
                </p>
              </Tooltip.Content>
            </Tooltip>

            <span className="inline-flex items-center gap-1 text-xs text-muted">
              <User aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
              <span>{headerUnit.uploaderName}</span>
            </span>

            {headerUnit.sourceBundleName !== null ? (
              <TruncatedText
                className="max-w-44 text-xs text-muted"
                text={headerUnit.sourceBundleName}
              />
            ) : null}

            {isReady ? (
              <button
                aria-expanded={unit !== null ? isClaimOpen : undefined}
                className={cn(
                  `
                    inline-flex studio-press items-center gap-1.5 rounded-full border px-2.5 py-1
                    text-xs font-medium transition-colors
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                    disabled:cursor-default disabled:opacity-75
                  `,
                  headerUnit.workId !== null
                    ? `
                      border-accent/30 bg-accent-soft/55 text-accent-soft-foreground
                      hover:bg-accent-soft
                    `
                    : `
                      border-warning/45 bg-warning-soft/75 text-warning-soft-foreground
                      hover:bg-warning-soft
                    `,
                )}
                data-testid={unit !== null ? 'canvas-work-claim-trigger' : undefined}
                disabled={isDetailLoading}
                type="button"
                onClick={() =>
                  setClaimPanelUnitId((prev) => (prev === headerUnit.id ? null : headerUnit.id))
                }
              >
                <Link2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="max-w-44 truncate">
                  {headerUnit.workId !== null
                    ? `归属：${headerUnit.workTitle ?? `作品 #${headerUnit.workId}`}`
                    : '待认领作品 · 点击绑定'}
                </span>
              </button>
            ) : headerUnit.workId !== null ? (
              <StatusBadge tone="accent">
                归属：{headerUnit.workTitle ?? `作品 #${headerUnit.workId}`}
              </StatusBadge>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {isReady ? (
              <>
                <Button
                  isDisabled={isDetailLoading || isActionBusy}
                  isPending={isDiscarding}
                  size="sm"
                  type="button"
                  variant="danger-soft"
                  onPress={() => void handleDiscard()}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  放弃
                </Button>

                <div className="flex items-center gap-1">
                  <Button
                    isDisabled={isDetailLoading || isActionBusy}
                    isPending={isPromoting}
                    size="sm"
                    type="button"
                    variant="primary"
                    onPress={() => void handlePromote()}
                  >
                    {({ isPending }) =>
                      isPending ? (
                        <>
                          <Spinner color="current" size="sm" />
                          <span>转正中…</span>
                        </>
                      ) : (
                        <>
                          <Rocket aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                          <span>
                            {headerUnit.targetChapterId !== null
                              ? isDirty
                                ? '保存并替换入库'
                                : '替换入库'
                              : isDirty
                                ? '保存并转正'
                                : '转正入库'}
                          </span>
                        </>
                      )
                    }
                  </Button>

                  <Popover>
                    <Button
                      aria-label="配置转正发布选项"
                      isDisabled={isDetailLoading || isActionBusy}
                      isIconOnly
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      <SlidersHorizontal
                        aria-hidden="true"
                        className="size-3.5"
                        strokeWidth={1.75}
                      />
                    </Button>
                    <Popover.Content placement="bottom end">
                      <Popover.Dialog className="flex w-64 flex-col gap-2.5 p-3">
                        <Popover.Heading className="text-xs font-semibold text-foreground">
                          单话转正发布选项
                        </Popover.Heading>
                        <Switch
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
                            <span className="text-xs text-foreground">转正后立即发布章节</span>
                          </Switch.Content>
                        </Switch>
                        <Switch
                          isDisabled={!autoPublish}
                          isSelected={autoPublish && publishWork}
                          size="sm"
                          onChange={setPublishWork}
                        >
                          <Switch.Content>
                            <Switch.Control>
                              <Switch.Thumb />
                            </Switch.Control>
                            <span className="text-xs text-foreground">作品为草稿时同步上架</span>
                          </Switch.Content>
                        </Switch>
                      </Popover.Dialog>
                    </Popover.Content>
                  </Popover>
                </div>
              </>
            ) : null}

            <div className="flex items-center gap-1 border-l border-separator/80 pl-1.5">
              <Tooltip delay={150}>
                <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                  <Button
                    aria-label="上一话"
                    isDisabled={isActionBusy || prevUnitId === null}
                    isIconOnly
                    size="sm"
                    type="button"
                    variant="secondary"
                    onPress={() => void onNavigateUnit(prevUnitId)}
                  >
                    <ChevronUp aria-hidden="true" className="size-4" strokeWidth={1.75} />
                  </Button>
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="text-xs">上一话（Alt + ↑）</p>
                </Tooltip.Content>
              </Tooltip>

              <Tooltip delay={150}>
                <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                  <Button
                    isDisabled={isActionBusy || (!isDirty && nextUnitId === null)}
                    isPending={isAdvancing}
                    size="sm"
                    type="button"
                    variant="secondary"
                    onPress={() => void handleSaveAndNext()}
                  >
                    <span>{isDirty ? '保存并下一话' : '下一话'}</span>
                    <ChevronDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  </Button>
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="text-xs">下一话（Alt + ↓）</p>
                </Tooltip.Content>
              </Tooltip>
            </div>
          </div>
        </div>

        {unit !== null && isReady && isClaimOpen ? (
          <div className="studio-scrollbar max-h-[50dvh] overflow-y-auto">
            <WorkClaimPanel
              key={`${unit.id}-${unit.workId ?? 'unbound'}`}
              clusterUnits={mergedClusterTargets.length > 1 ? mergedClusterTargets : undefined}
              contentType={unit.contentType}
              currentWorkId={unit.workId}
              suggestedMeta={effectiveSuggestedMeta}
              targetUnits={[currentUnitTarget]}
              onBeforeBind={prepareTargetsWithFreshVersion}
              onBound={() => {
                setClaimPanelUnitId(null);
              }}
              onClose={() => setClaimPanelUnitId(null)}
              onOpenQuickCreate={(selectedUnits) =>
                void handleOpenQuickCreateFromClaim(selectedUnits)
              }
            />
          </div>
        ) : null}
      </div>

      {isReady ? (
        unit !== null ? (
          unit.contentType === ContentType.Manga ? (
            <CloudMangaWorkbench
              key={unit.id}
              columns={mangaColumns}
              saveHandleRef={saveHandleRef}
              unit={unit}
              onDirtyChange={handleDirtyChange}
              onRequestRefresh={handleRefreshUnit}
            />
          ) : (
            <CloudNovelStagingEditor
              key={unit.id}
              saveHandleRef={saveHandleRef}
              unit={unit}
              onDirtyChange={handleDirtyChange}
              onRequestRefresh={handleRefreshUnit}
            />
          )
        ) : activeUnitSummary !== null ? (
          activeUnitSummary.contentType === ContentType.Manga ? (
            <StagingMangaPendingBody
              columns={mangaColumns}
              showSkeleton={showBodySkeleton}
              summary={activeUnitSummary}
            />
          ) : (
            <StagingNovelPendingBody showSkeleton={showBodySkeleton} summary={activeUnitSummary} />
          )
        ) : null
      ) : headerUnit.status === StagingUnitStatus.Promoted ? (
        <div className="flex flex-1 studio-content-reveal items-center justify-center p-6">
          <EmptyState
            action={
              headerUnit.workId !== null ? (
                <Link
                  className="
                    inline-flex studio-press items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2
                    text-xs font-medium text-accent-foreground transition-colors
                    hover:bg-accent/90
                  "
                  params={{ workId: String(headerUnit.workId) }}
                  search={DEFAULT_WORK_STUDIO_SEARCH}
                  to="/works/$workId"
                >
                  <span>
                    前往《{headerUnit.workTitle ?? `作品 #${headerUnit.workId}`}》查看章节
                  </span>
                  <ExternalLink aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                </Link>
              ) : undefined
            }
            description={`章节《${headerUnit.title}》已转正入库，暂存目录已收口。`}
            icon={
              <CheckCircle2 aria-hidden="true" className="size-5 text-success" strokeWidth={1.6} />
            }
            title="该话已转正入库"
          />
        </div>
      ) : headerUnit.status === StagingUnitStatus.Uploading ? (
        <div className="flex flex-1 studio-content-reveal items-center justify-center p-6">
          <EmptyState
            description="该暂存话仍在上传封板中，可在顶栏「上传队列」胶囊查看实时进度。"
            icon={<Spinner color="accent" size="md" />}
            title="正在上传中"
          />
        </div>
      ) : (
        <div className="flex flex-1 studio-content-reveal items-center justify-center p-6">
          <EmptyState
            action={
              <Button
                size="sm"
                type="button"
                variant="secondary"
                onPress={() => void onBackToQueue()}
              >
                <span>返回队列</span>
                <ArrowRight aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              </Button>
            }
            description="该暂存话已被放弃，不再支持编辑或转正。"
            icon={<Inbox aria-hidden="true" className="size-5" strokeWidth={1.5} />}
            title="该话已放弃"
          />
        </div>
      )}
    </section>
  );
};
