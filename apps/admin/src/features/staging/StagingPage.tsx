import { Button, ListBox, Modal, SearchField, Select, Switch, toast } from '@heroui/react';
import type { Key } from '@heroui/react';
import { safe } from '@orpc/client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useBlocker, useNavigate, useSearch } from '@tanstack/react-router';
import { CloudUpload, Link2, RotateCw, X } from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useState, useSyncExternalStore } from 'react';

import { ErrorState } from '@/components/ErrorState';
import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { ResizeHandle } from '@/components/ResizeHandle';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/StudioSelect';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { useAuthStore } from '@/features/auth/auth.store';
import { formatAdminUploadError } from '@/features/upload/engine';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import { CONTENT_TYPE_OPTIONS } from '@/features/works/work-display';
import { orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { useDebouncedSearchValue, useDialogOpenSession } from '@/lib/ui-hooks';
import { confirm } from '@/stores/confirm.store';
import {
  STAGING_SIDEBAR_DEFAULT_WIDTH,
  STAGING_SIDEBAR_MAX_WIDTH,
  STAGING_SIDEBAR_MIN_WIDTH,
  useUiStore,
} from '@/stores/ui.store';
import type { AdminStagingUnitListItem } from '@moelian/contracts/admin';
import {
  ContentTypeSchema,
  StagingUnitStatus,
  StagingUnitStatusSchema,
} from '@moelian/contracts/common';
import type { ContentType, SuggestedWorkMeta } from '@moelian/contracts/common';

import { BatchPromoteDialog } from './BatchPromoteDialog';
import type { BatchPromoteRequest } from './BatchPromoteDialog';
import { QuickCreateWorkDrawer } from './QuickCreateWorkDrawer';
import type { QuickCreateWorkRequest } from './QuickCreateWorkDrawer';
import {
  countActiveStagingFilters,
  DEFAULT_STAGING_SEARCH,
  DEFAULT_STAGING_STATUS,
  normalizeStagingSearch,
  STAGING_SEARCH_MAX_LENGTH,
  toAdminStagingListQuery,
} from './search';
import type { StagingSearch } from './search';
import {
  flattenClusterUnitIds,
  groupStagingUnitsIntoClusters,
  invalidateStagingCaches,
  prefetchStagingUnitDetail,
  resolveAdjacentUnitId,
  STAGING_STATUS_OPTIONS,
  summarizeBatchStagingResults,
} from './staging-helpers';
import type { StagingBindTarget, StagingWorkbenchDirtyEvent } from './staging-helpers';
import { StagingQueueSidebar } from './StagingQueueSidebar';
import { StagingUnitCanvas } from './StagingUnitCanvas';
import { WorkClaimPanel } from './WorkClaimPanel';

const DESKTOP_BREAKPOINT_QUERY = '(min-width: 1024px)';
const STAGING_SIDEBAR_WIDTH_CSS_VAR = '--staging-sidebar-w' as const;
const STAGING_CANVAS_MIN_WIDTH = 520;

const parseContentTypeKey = (key: Key | null) => {
  const parsed = ContentTypeSchema.safeParse(key);
  return parsed.success ? parsed.data : undefined;
};

const parseStatusKey = (key: Key | null) => {
  const parsed = StagingUnitStatusSchema.safeParse(key);
  return parsed.success ? parsed.data : undefined;
};

const subscribeDesktopViewport = (onStoreChange: () => void): (() => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const media = window.matchMedia(DESKTOP_BREAKPOINT_QUERY);
  media.addEventListener('change', onStoreChange);
  return () => {
    media.removeEventListener('change', onStoreChange);
  };
};

const getDesktopViewportSnapshot = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(DESKTOP_BREAKPOINT_QUERY).matches
    : true;

const useIsDesktopViewport = (): boolean =>
  useSyncExternalStore(subscribeDesktopViewport, getDesktopViewportSnapshot, () => true);

interface BatchClaimModalState {
  readonly contentType: ContentType;
  readonly suggestedMeta: SuggestedWorkMeta | null;
  readonly targetUnits: ReadonlyArray<StagingBindTarget>;
}

export interface StagingPageViewProps {
  readonly search: StagingSearch;
  readonly onSearchChange: (nextSearch: StagingSearch) => void;
}

export const StagingPageView = ({ search, onSearchChange }: StagingPageViewProps) => {
  const currentAdminId = useAuthStore((state) => state.admin?.id ?? null);
  const openForInbox = useUploadDialogStore((state) => state.openForInbox);
  const stagingSidebarWidth = useUiStore((state) => state.stagingSidebarWidth);
  const setStagingSidebarWidth = useUiStore((state) => state.setStagingSidebarWidth);
  const isDesktop = useIsDesktopViewport();

  const [selectedUnitIds, setSelectedUnitIds] = useState<ReadonlySet<string>>(() => new Set());
  const [quickCreateRequest, setQuickCreateRequest] = useState<QuickCreateWorkRequest | null>(null);
  const [batchPromoteRequest, setBatchPromoteRequest] = useState<BatchPromoteRequest | null>(null);
  const [batchClaimState, setBatchClaimState] = useState<BatchClaimModalState | null>(null);
  const [cachedBatchClaimState, setCachedBatchClaimState] = useState<BatchClaimModalState | null>(
    null,
  );
  const [claimingSession, setClaimingSession] = useState<number | null>(null);
  const [canvasDirtyEvent, setCanvasDirtyEvent] = useState<StagingWorkbenchDirtyEvent | null>(null);

  if (batchClaimState !== null && batchClaimState !== cachedBatchClaimState) {
    setCachedBatchClaimState(batchClaimState);
  }
  const batchClaimOpen = batchClaimState !== null;
  const batchClaimSession = useDialogOpenSession(batchClaimOpen);
  const displayBatchClaimState = batchClaimState ?? cachedBatchClaimState;
  const isBatchClaiming = batchClaimOpen && claimingSession === batchClaimSession;

  const updateSearch = (patch: Partial<StagingSearch>): void => {
    onSearchChange(
      normalizeStagingSearch({
        ...search,
        ...patch,
      }),
    );
  };

  const [draftQ, setDraftQ] = useDebouncedSearchValue(search.q, (nextQ) => {
    updateSearch({ q: nextQ, page: undefined });
  });

  const listQuery = useQuery({
    ...orpc.admin.stagingUnits.list.queryOptions({
      input: {
        query: toAdminStagingListQuery(search, currentAdminId),
      },
    }),
    placeholderData: keepPreviousData,
  });

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const clusters = groupStagingUnitsIntoClusters(items);
  const orderedUnitIds = flattenClusterUnitIds(clusters);
  const activeFilterCount = countActiveStagingFilters(search);
  const effectiveStatus = search.status ?? DEFAULT_STAGING_STATUS;
  const effectivePage = search.page ?? 1;

  const validItemIdSet = new Set(orderedUnitIds);
  const effectiveSelectedIds = new Set(
    [...selectedUnitIds].filter((unitId) => validItemIdSet.has(unitId)),
  );

  const firstDefaultUnitId =
    clusters
      .flatMap((cluster) => cluster.units)
      .find((unit) => unit.status === StagingUnitStatus.Ready)?.id ??
    orderedUnitIds[0] ??
    null;

  // 桌面端自动选中队列首条就绪话直接铺开画布；窄屏依赖显式 URL unitId 在队列/画布间切换。
  const effectiveActiveUnitId = search.unitId ?? (isDesktop ? firstDefaultUnitId : null);
  const activeUnitSummary =
    effectiveActiveUnitId !== null
      ? (items.find((item) => item.id === effectiveActiveUnitId) ?? null)
      : null;
  const prevUnitId = resolveAdjacentUnitId(orderedUnitIds, effectiveActiveUnitId, 'prev');
  const nextUnitId = resolveAdjacentUnitId(orderedUnitIds, effectiveActiveUnitId, 'next');

  const isCanvasDirty =
    canvasDirtyEvent?.unitId === effectiveActiveUnitId && canvasDirtyEvent.dirty;

  useBlocker({
    enableBeforeUnload: () => isCanvasDirty,
    disabled: !isCanvasDirty,
    shouldBlockFn: async ({ current, next }) => {
      if (!isCanvasDirty || current.pathname === next.pathname) {
        return false;
      }
      const confirmed = await confirm({
        title: '离开收稿整理台？',
        description: '当前暂存话还有未保存的整理修改，离开后更改将丢失。',
        confirmLabel: '放弃并离开',
        cancelLabel: '继续编辑',
        tone: 'warning',
      });
      return !confirmed;
    },
  });

  const activeCluster =
    effectiveActiveUnitId !== null
      ? (clusters.find((cluster) =>
          cluster.units.some((unit) => unit.id === effectiveActiveUnitId),
        ) ?? null)
      : null;
  const activeClusterClaimTargets: ReadonlyArray<StagingBindTarget> =
    activeCluster !== null && !activeCluster.bound && !activeCluster.isUnclassified
      ? activeCluster.units
          .filter((unit) => unit.status === StagingUnitStatus.Ready)
          .map((unit) => ({ id: unit.id, version: unit.version }))
      : [];
  const activeClusterSuggestedMeta =
    activeCluster !== null && !activeCluster.bound && !activeCluster.isUnclassified
      ? activeCluster.suggestedMeta
      : null;

  const confirmLeaveIfDirty = async (): Promise<boolean> => {
    if (!isCanvasDirty) {
      return true;
    }
    return confirm({
      title: '放弃未保存的整理修改？',
      description: '当前暂存话还有未保存的编辑内容，切换后将丢失本次修改。',
      confirmLabel: '放弃并切换',
      cancelLabel: '继续编辑',
      tone: 'warning',
    });
  };

  const handleNavigateUnit = async (
    targetUnitId: string | null,
    options?: { readonly skipDirtyConfirm?: boolean },
  ): Promise<void> => {
    if (targetUnitId === effectiveActiveUnitId) {
      if (targetUnitId !== search.unitId) {
        updateSearch({ unitId: targetUnitId ?? undefined });
      }
      return;
    }
    if (options?.skipDirtyConfirm !== true && !(await confirmLeaveIfDirty())) {
      return;
    }
    setCanvasDirtyEvent(null);
    updateSearch({ unitId: targetUnitId ?? undefined });
  };

  const handleBackToQueue = async (): Promise<void> => {
    if (!(await confirmLeaveIfDirty())) {
      return;
    }
    setCanvasDirtyEvent(null);
    updateSearch({ unitId: undefined });
  };

  const handleToggleUnitSelection = (unitId: string, selected: boolean): void => {
    setSelectedUnitIds((prev) => {
      const next = new Set(prev);
      if (selected) {
        next.add(unitId);
      } else {
        next.delete(unitId);
      }
      return next;
    });
  };

  const handleToggleClusterSelection = (
    unitIds: ReadonlyArray<string>,
    selected: boolean,
  ): void => {
    setSelectedUnitIds((prev) => {
      const next = new Set(prev);
      for (const unitId of unitIds) {
        if (selected) {
          next.add(unitId);
        } else {
          next.delete(unitId);
        }
      }
      return next;
    });
  };

  const handleClaimUnits = (units: ReadonlyArray<AdminStagingUnitListItem>): void => {
    const first = units[0];
    if (first === undefined) {
      return;
    }
    const matchingCluster = clusters.find(
      (cluster) =>
        !cluster.bound &&
        !cluster.isUnclassified &&
        units.every((unit) => cluster.units.some((member) => member.id === unit.id)),
    );
    setBatchClaimState({
      contentType: first.contentType,
      suggestedMeta:
        matchingCluster?.suggestedMeta ??
        units.find((unit) => unit.suggestedMeta !== null)?.suggestedMeta ??
        null,
      targetUnits: units.map((unit) => ({ id: unit.id, version: unit.version })),
    });
  };

  const handleDiscardUnits = async (
    units: ReadonlyArray<AdminStagingUnitListItem>,
  ): Promise<void> => {
    if (units.length === 0) {
      return;
    }
    const confirmed = await confirm({
      title: `批量放弃 ${units.length} 话暂存稿？`,
      description: '放弃后所选暂存话将从待整理池移除，关联暂存文件将按回收周期自动清理。',
      confirmLabel: '确认放弃',
      cancelLabel: '取消',
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }

    const results = await Promise.all(
      units.map((unit) =>
        safe(
          orpcClient.admin.stagingUnits.discard({
            params: { id: unit.id },
          }),
        ),
      ),
    );
    const summary = summarizeBatchStagingResults(results, '放弃暂存话失败');
    if (summary.sessionInvalidated) {
      return;
    }

    invalidateStagingCaches(queryClient);
    setSelectedUnitIds(new Set());
    if (effectiveActiveUnitId !== null && units.some((u) => u.id === effectiveActiveUnitId)) {
      setCanvasDirtyEvent(null);
      updateSearch({ unitId: undefined });
    }
    if (summary.successCount === 0) {
      toast.danger(summary.firstError ?? '放弃暂存话失败，请稍后重试');
      return;
    }
    if (summary.failedCount > 0) {
      toast.warning(`已放弃 ${summary.successCount} / ${units.length} 话，其余项状态已变化`);
    } else {
      toast.success(`已放弃 ${summary.successCount} 话暂存稿`);
    }
  };

  const isUnboundScope = search.unboundOnly === true && effectiveStatus === StagingUnitStatus.Ready;
  const isAllReadyScope =
    search.unboundOnly !== true && effectiveStatus === StagingUnitStatus.Ready;

  const hasNarrowActiveUnit = search.unitId !== undefined;
  const showToolbar = isDesktop || !hasNarrowActiveUnit;

  return (
    <WorkspaceShell
      bodyClassName="
        p-0
        sm:px-0
        lg:px-0
      "
      contained
      maxWidth="full"
      toolbar={
        showToolbar ? (
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <Button size="sm" type="button" variant="primary" onPress={() => openForInbox()}>
                <CloudUpload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                导入发布包
              </Button>

              <LayoutGroup id="staging-scope-tabs">
                <fieldset
                  aria-label="收稿范围筛选"
                  className="
                    inline-flex items-center rounded-xl border border-separator
                    bg-surface-secondary/55 p-0.5
                  "
                >
                  <button
                    aria-pressed={isAllReadyScope}
                    className={cn(
                      `
                        relative rounded-lg px-2.5 py-1 text-xs font-medium transition-colors
                        focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                      `,
                      isAllReadyScope
                        ? 'text-accent-soft-foreground'
                        : `
                          text-muted
                          hover:text-foreground
                        `,
                    )}
                    type="button"
                    onClick={() =>
                      updateSearch({
                        status: undefined,
                        unboundOnly: undefined,
                        page: undefined,
                      })
                    }
                  >
                    {isAllReadyScope ? (
                      <MotionIndicator
                        className="absolute inset-0 rounded-lg bg-surface shadow-xs"
                        layoutId="staging-scope-indicator"
                      />
                    ) : null}
                    <span className="relative z-10">全部就绪</span>
                  </button>
                  <button
                    aria-pressed={isUnboundScope}
                    className={cn(
                      `
                        relative rounded-lg px-2.5 py-1 text-xs font-medium transition-colors
                        focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                      `,
                      isUnboundScope
                        ? 'text-accent-soft-foreground'
                        : `
                          text-muted
                          hover:text-foreground
                        `,
                    )}
                    type="button"
                    onClick={() =>
                      updateSearch({
                        status: undefined,
                        unboundOnly: true,
                        page: undefined,
                      })
                    }
                  >
                    {isUnboundScope ? (
                      <MotionIndicator
                        className="absolute inset-0 rounded-lg bg-surface shadow-xs"
                        layoutId="staging-scope-indicator"
                      />
                    ) : null}
                    <span className="relative z-10">待认领</span>
                  </button>
                </fieldset>
              </LayoutGroup>

              <Switch
                isSelected={search.mineOnly === true}
                size="sm"
                onChange={(selected) =>
                  updateSearch({ mineOnly: selected ? true : undefined, page: undefined })
                }
              >
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <span className="text-xs font-medium text-foreground">仅我上传</span>
                </Switch.Content>
              </Switch>

              <Select
                aria-label="按内容类型筛选"
                className="w-28"
                placeholder="全部类型"
                value={search.contentType ?? null}
                variant="secondary"
                onChange={(key) =>
                  updateSearch({ contentType: parseContentTypeKey(key), page: undefined })
                }
                onClear={() => updateSearch({ contentType: undefined, page: undefined })}
              >
                <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
                  <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
                  <Select.ClearButton />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {CONTENT_TYPE_OPTIONS.map((option) => (
                      <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
                        {option.label}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>

              <Select
                aria-label="按暂存状态筛选"
                className="w-30"
                placeholder="待整理"
                value={effectiveStatus}
                variant="secondary"
                onChange={(key) => {
                  const nextStatus = parseStatusKey(key);
                  updateSearch({
                    status: nextStatus,
                    unboundOnly:
                      nextStatus !== undefined && nextStatus !== StagingUnitStatus.Ready
                        ? undefined
                        : search.unboundOnly,
                    page: undefined,
                  });
                }}
              >
                <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
                  <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {STAGING_STATUS_OPTIONS.map((option) => (
                      <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
                        {option.label}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>

              <SearchField
                aria-label="搜索暂存章节或来源包名"
                className="
                  w-full
                  sm:w-56
                "
                name="staging-search"
                value={draftQ}
                variant="secondary"
                onChange={setDraftQ}
              >
                <SearchField.Group className="h-8 min-h-8">
                  <SearchField.SearchIcon />
                  <SearchField.Input
                    className="text-xs"
                    maxLength={STAGING_SEARCH_MAX_LENGTH}
                    placeholder="搜章节、书名或包名…"
                  />
                  <SearchField.ClearButton />
                </SearchField.Group>
              </SearchField>

              {activeFilterCount > 0 ? (
                <Button
                  className="whitespace-nowrap"
                  size="sm"
                  type="button"
                  variant="tertiary"
                  onPress={() =>
                    onSearchChange(
                      normalizeStagingSearch({
                        ...DEFAULT_STAGING_SEARCH,
                        unitId: search.unitId,
                      }),
                    )
                  }
                >
                  <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  清空筛选
                </Button>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <StatusBadge
                className="min-w-20 justify-center whitespace-nowrap tabular-nums"
                tone="neutral"
              >
                {listQuery.data === undefined ? '\u2014' : `共 ${total} 话`}
              </StatusBadge>
              <Button
                isDisabled={listQuery.isFetching}
                size="sm"
                type="button"
                variant="secondary"
                onPress={() => invalidateStagingCaches(queryClient)}
              >
                <RotateCw
                  aria-hidden="true"
                  className={cn('size-3.5', listQuery.isFetching && 'animate-spin')}
                  strokeWidth={1.75}
                />
                刷新
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      {listQuery.isError && listQuery.data === undefined ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <ErrorState
            description={formatAdminUploadError(listQuery.error, '加载收稿队列失败')}
            title="无法加载收稿队列"
            onRetry={() => void listQuery.refetch()}
          />
        </div>
      ) : (
        <div
          className="
            flex min-h-0 flex-1 flex-col
            lg:flex-row
          "
        >
          <StagingQueueSidebar
            activeUnitId={effectiveActiveUnitId}
            className={
              hasNarrowActiveUnit
                ? `
                  hidden
                  lg:flex
                `
                : 'flex'
            }
            clusters={clusters}
            isLoading={listQuery.isPending}
            isRefetching={listQuery.isFetching && listQuery.data !== undefined}
            page={effectivePage}
            selectedUnitIds={effectiveSelectedIds}
            total={total}
            onClaimUnits={handleClaimUnits}
            onClearSelection={() => setSelectedUnitIds(new Set())}
            onDiscardUnits={(units) => void handleDiscardUnits(units)}
            onOpenInboxDrop={openForInbox}
            onPageChange={(nextPage) => updateSearch({ page: nextPage })}
            onPrefetchUnit={(unitId) => prefetchStagingUnitDetail(queryClient, unitId)}
            onPromoteUnits={(workId, workTitle, units) =>
              setBatchPromoteRequest({ workId, workTitle, units })
            }
            onSelectUnit={(unitId) => void handleNavigateUnit(unitId)}
            onToggleClusterSelection={handleToggleClusterSelection}
            onToggleUnitSelection={handleToggleUnitSelection}
          />

          <ResizeHandle
            aria-label="调整收稿队列侧栏宽度"
            className="
              hidden
              lg:flex
            "
            cssVar={STAGING_SIDEBAR_WIDTH_CSS_VAR}
            defaultValue={STAGING_SIDEBAR_DEFAULT_WIDTH}
            edge="right"
            max={STAGING_SIDEBAR_MAX_WIDTH}
            min={STAGING_SIDEBAR_MIN_WIDTH}
            minSiblingSize={STAGING_CANVAS_MIN_WIDTH}
            testId="staging-sidebar-resizer"
            value={stagingSidebarWidth}
            onCommit={setStagingSidebarWidth}
          />

          <StagingUnitCanvas
            activeUnitId={effectiveActiveUnitId}
            activeUnitSummary={activeUnitSummary}
            className={
              hasNarrowActiveUnit
                ? 'flex min-w-0'
                : `
                  hidden min-w-0
                  lg:flex
                `
            }
            clusterClaimTargets={activeClusterClaimTargets}
            clusterSuggestedMeta={activeClusterSuggestedMeta}
            hasQueueItems={orderedUnitIds.length > 0}
            nextUnitId={nextUnitId}
            prevUnitId={prevUnitId}
            onBackToQueue={handleBackToQueue}
            onDirtyChange={setCanvasDirtyEvent}
            onNavigateUnit={handleNavigateUnit}
            onOpenInboxDrop={openForInbox}
            onOpenQuickCreate={setQuickCreateRequest}
          />
        </div>
      )}

      <Modal.Backdrop
        isDismissable={!isBatchClaiming}
        isKeyboardDismissDisabled={isBatchClaiming}
        isOpen={batchClaimOpen}
        variant="blur"
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !isBatchClaiming) {
            setBatchClaimState(null);
          }
        }}
      >
        <Modal.Container placement="center" size="lg">
          <Modal.Dialog
            className="
              flex max-h-[85dvh] flex-col
              sm:max-w-170
            "
            data-testid="staging-batch-claim-dialog"
          >
            <Modal.CloseTrigger isDisabled={isBatchClaiming} />
            <Modal.Header className="flex items-center gap-2.5 border-b border-separator pb-3">
              <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
                <Link2 aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </Modal.Icon>
              <Modal.Heading>批量认领归属作品</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="studio-scrollbar overflow-y-auto py-4">
              {displayBatchClaimState !== null ? (
                <WorkClaimPanel
                  key={batchClaimSession}
                  contentType={displayBatchClaimState.contentType}
                  suggestedMeta={displayBatchClaimState.suggestedMeta}
                  targetUnits={displayBatchClaimState.targetUnits}
                  onBindingChange={(binding) =>
                    setClaimingSession((prev) =>
                      binding ? batchClaimSession : prev === batchClaimSession ? null : prev,
                    )
                  }
                  onBound={() => {
                    setBatchClaimState(null);
                    setSelectedUnitIds(new Set());
                  }}
                  onOpenQuickCreate={(selectedUnits) => {
                    const current = displayBatchClaimState;
                    setBatchClaimState(null);
                    setQuickCreateRequest({
                      contentType: current.contentType,
                      suggestedMeta: current.suggestedMeta,
                      targetUnits: selectedUnits,
                    });
                  }}
                />
              ) : null}
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <QuickCreateWorkDrawer
        request={quickCreateRequest}
        onClose={() => setQuickCreateRequest(null)}
        onCreatedAndBound={() => {
          setSelectedUnitIds(new Set());
        }}
      />

      <BatchPromoteDialog
        request={batchPromoteRequest}
        onClose={() => setBatchPromoteRequest(null)}
        onInspectUnit={(unitId) => void handleNavigateUnit(unitId)}
        onPromoted={() => {
          setSelectedUnitIds(new Set());
        }}
      />
    </WorkspaceShell>
  );
};

export const StagingPage = () => {
  const search = useSearch({ from: '/_authenticated/staging' });
  const navigate = useNavigate({ from: '/staging' });

  return (
    <StagingPageView
      search={search}
      onSearchChange={(nextSearch) => {
        void navigate({ search: nextSearch, replace: true });
      }}
    />
  );
};
