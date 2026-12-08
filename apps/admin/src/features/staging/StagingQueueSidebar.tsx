import { Button, Checkbox, Pagination, Skeleton, Tooltip } from '@heroui/react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudUpload,
  FileText,
  FolderOpen,
  Link2,
  Rocket,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';

import { MotionFloatBar } from '@/components/motion/MotionFloatBar';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { uploadEngine } from '@/features/upload/engine';
import { CONTENT_TYPE_SHORT_LABELS } from '@/features/works/work-display';
import { formatByteSize } from '@/lib/format';
import { cn } from '@/lib/tv';
import type { AdminStagingUnitListItem } from '@moelian/contracts/admin';
import { ContentType, formatSiteDateTime, StagingUnitStatus } from '@moelian/contracts/common';
import type { InspectionResult } from '@moelian/upload-engine/client';

import { STAGING_PAGE_LIMIT } from './search';
import {
  describeStagingExpiry,
  formatStagingUnitSize,
  STAGING_STATUS_META,
} from './staging-helpers';
import type { StagingWorkCluster } from './staging-helpers';

const SKELETON_CLUSTERS = [1, 2, 3] as const;
const SKELETON_CLUSTER_ROWS = [1, 2] as const;
const PREFETCH_HOVER_DELAY_MS = 65;

export interface StagingQueueSidebarProps {
  readonly clusters: ReadonlyArray<StagingWorkCluster>;
  readonly activeUnitId: string | null;
  readonly selectedUnitIds: ReadonlySet<string>;
  readonly isLoading: boolean;
  readonly isRefetching: boolean;
  readonly total: number;
  readonly page: number;
  readonly className?: string;
  readonly onSelectUnit: (unitId: string) => void;
  readonly onToggleUnitSelection: (unitId: string, selected: boolean) => void;
  readonly onToggleClusterSelection: (unitIds: ReadonlyArray<string>, selected: boolean) => void;
  readonly onClearSelection: () => void;
  readonly onPageChange: (nextPage: number) => void;
  readonly onPrefetchUnit?: (unitId: string) => void;
  readonly onOpenInboxDrop: (initialInspection?: Promise<InspectionResult>) => void;
  readonly onClaimUnits: (units: ReadonlyArray<AdminStagingUnitListItem>) => void;
  readonly onPromoteUnits: (
    workId: number,
    workTitle: string,
    units: ReadonlyArray<AdminStagingUnitListItem>,
  ) => void;
  readonly onDiscardUnits: (units: ReadonlyArray<AdminStagingUnitListItem>) => void;
}

export const StagingQueueSidebar = ({
  clusters,
  activeUnitId,
  selectedUnitIds,
  isLoading,
  isRefetching,
  total,
  page,
  className,
  onSelectUnit,
  onToggleUnitSelection,
  onToggleClusterSelection,
  onClearSelection,
  onPageChange,
  onPrefetchUnit,
  onOpenInboxDrop,
  onClaimUnits,
  onPromoteUnits,
  onDiscardUnits,
}: StagingQueueSidebarProps) => {
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [failedPreviewUrls, setFailedPreviewUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (prefetchTimerRef.current !== null) {
        clearTimeout(prefetchTimerRef.current);
      }
    },
    [],
  );

  const cancelScheduledPrefetch = (): void => {
    if (prefetchTimerRef.current !== null) {
      clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const scheduleUnitPrefetch = (unitId: string, immediate = false): void => {
    if (onPrefetchUnit === undefined || unitId === activeUnitId) {
      return;
    }
    cancelScheduledPrefetch();
    if (immediate) {
      onPrefetchUnit(unitId);
      return;
    }
    prefetchTimerRef.current = setTimeout(() => {
      prefetchTimerRef.current = null;
      onPrefetchUnit(unitId);
    }, PREFETCH_HOVER_DELAY_MS);
  };

  const allUnits = clusters.flatMap((cluster) => cluster.units);
  const selectedUnits = allUnits.filter((unit) => selectedUnitIds.has(unit.id));
  const selectedReadyUnits = selectedUnits.filter(
    (unit) => unit.status === StagingUnitStatus.Ready,
  );
  const firstSelectedReady = selectedReadyUnits[0];
  const sameContentType =
    firstSelectedReady !== undefined &&
    selectedReadyUnits.every((unit) => unit.contentType === firstSelectedReady.contentType);
  const sameBoundWork =
    firstSelectedReady !== undefined &&
    firstSelectedReady.workId !== null &&
    selectedReadyUnits.every((unit) => unit.workId === firstSelectedReady.workId);
  const hasPromotableSelected =
    sameBoundWork && selectedReadyUnits.some((unit) => unit.targetChapterId === null);

  const pageCount = Math.max(1, Math.ceil(total / STAGING_PAGE_LIMIT));

  const toggleClusterCollapsed = (clusterKey: string): void => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(clusterKey)) {
        next.delete(clusterKey);
      } else {
        next.add(clusterKey);
      }
      return next;
    });
  };

  const markPreviewFailed = (url: string): void => {
    setFailedPreviewUrls((prev) => {
      if (prev.has(url)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setIsDraggingOver(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setIsDraggingOver(false);
    // 必须在同步事件帧内捕获 DataTransfer，避免浏览器跨微任务清空拖放目录项。
    const pending = uploadEngine.inspect(event.nativeEvent, { mode: 'inbox' });
    onOpenInboxDrop(pending);
  };

  return (
    <aside
      aria-label="收稿队列侧栏"
      className={cn(
        `
          flex min-h-0 flex-1 flex-col bg-surface
          lg:w-(--staging-sidebar-w,21rem) lg:max-w-[min(560px,calc(100%-520px))] lg:min-w-65
          lg:flex-none lg:shrink-0
        `,
        className,
      )}
      data-testid="staging-queue-sidebar"
    >
      <div className="shrink-0 border-b border-separator/80 p-3">
        <div
          className={cn(
            `
              flex items-center justify-between gap-2 rounded-xl border border-dashed px-3 py-2.5
              transition-colors
            `,
            isDraggingOver
              ? 'border-accent bg-accent-soft/45'
              : `
                border-border bg-surface-secondary/45
                hover:border-accent/50
              `,
          )}
          data-testid="staging-inbox-dropzone"
          onDragLeave={handleDragLeave}
          onDragOver={(event) => {
            event.preventDefault();
            setIsDraggingOver(true);
          }}
          onDrop={handleDrop}
        >
          <div className="flex min-w-0 items-center gap-2">
            <div
              className="
                flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft
                text-accent-soft-foreground
              "
            >
              <CloudUpload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-foreground">拖入发布包或章节目录</p>
              <p className="truncate text-2xs text-muted">支持合集 ZIP/CBZ、漫画目录、小说稿件</p>
            </div>
          </div>
          <Button size="sm" type="button" variant="secondary" onPress={() => onOpenInboxDrop()}>
            导入
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          aria-busy={isRefetching || undefined}
          className={cn(
            'studio-scrollbar min-h-0 flex-1 overflow-y-auto',
            isRefetching ? 'opacity-75 transition-opacity' : null,
          )}
          data-testid="staging-queue-list"
        >
          <div
            className={cn(
              'flex min-h-full flex-col gap-2.5 p-3',
              selectedUnits.length > 0 ? 'pb-28' : null,
            )}
          >
            {isLoading && clusters.length === 0 ? (
              <output
                aria-busy="true"
                aria-label="正在加载收稿队列"
                className="studio-skeleton-group flex flex-col gap-2.5 studio-fade-in"
                data-testid="staging-queue-skeleton"
              >
                {SKELETON_CLUSTERS.map((idx) => (
                  <div
                    key={idx}
                    className="overflow-hidden rounded-xl border border-separator bg-surface"
                  >
                    <div
                      className="
                        flex items-center gap-2 border-b border-separator/70 bg-surface-secondary/45
                        px-2.5 py-2
                      "
                    >
                      <Skeleton className="size-4 shrink-0 rounded-sm" />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <Skeleton className="h-3.5 w-2/3 rounded-sm" />
                        <Skeleton className="h-2.5 w-1/3 rounded-sm" />
                      </div>
                      <Skeleton className="h-5 w-10 shrink-0 rounded-md" />
                    </div>
                    <div className="flex flex-col divide-y divide-separator/60">
                      {SKELETON_CLUSTER_ROWS.map((row) => (
                        <div key={row} className="flex items-center gap-2.5 px-2.5 py-2">
                          <Skeleton className="h-11 w-8.5 shrink-0 rounded-md" />
                          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                            <Skeleton className="h-3.5 w-4/5 rounded-sm" />
                            <Skeleton className="h-3 w-1/3 rounded-sm" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </output>
            ) : clusters.length === 0 ? (
              <div
                className="
                  flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center
                "
              >
                <FolderOpen
                  aria-hidden="true"
                  className="size-6 text-muted opacity-70"
                  strokeWidth={1.5}
                />
                <p className="text-xs font-medium text-foreground">当前筛选下暂无暂存稿件</p>
                <p className="text-2xs text-muted">
                  可拖入新发布包，或调整上方筛选条件查看历史记录
                </p>
              </div>
            ) : (
              clusters.map((cluster) => {
                const collapsed = collapsedKeys.has(cluster.key);
                const selectableUnits = cluster.units.filter(
                  (unit) => unit.status === StagingUnitStatus.Ready,
                );
                const selectableIds = selectableUnits.map((unit) => unit.id);
                const selectedInClusterCount = selectableIds.filter((id) =>
                  selectedUnitIds.has(id),
                ).length;
                const allClusterSelected =
                  selectableIds.length > 0 && selectedInClusterCount === selectableIds.length;
                const someClusterSelected =
                  selectedInClusterCount > 0 && selectedInClusterCount < selectableIds.length;
                const clusterExpiry = describeStagingExpiry(cluster.earliestExpiresAt);
                const hasPromotableInCluster =
                  cluster.bound && selectableUnits.some((unit) => unit.targetChapterId === null);

                return (
                  <section
                    key={cluster.key}
                    className="overflow-hidden rounded-xl border border-separator bg-surface"
                    data-testid={`staging-cluster-${cluster.key}`}
                  >
                    <div
                      className="
                        flex items-center gap-1.5 border-b border-separator/70
                        bg-surface-secondary/45 px-2.5 py-2
                      "
                    >
                      <button
                        aria-expanded={!collapsed}
                        aria-label={
                          collapsed
                            ? `展开 ${cluster.displayTitle}`
                            : `收起 ${cluster.displayTitle}`
                        }
                        className="
                          inline-flex size-5 shrink-0 items-center justify-center rounded-md
                          text-muted
                          hover:bg-surface-secondary hover:text-foreground
                          focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                        "
                        type="button"
                        onClick={() => toggleClusterCollapsed(cluster.key)}
                      >
                        {collapsed ? (
                          <ChevronRight
                            aria-hidden="true"
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <ChevronDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        )}
                      </button>

                      {selectableIds.length > 0 ? (
                        <Checkbox
                          aria-label={`选择聚类 ${cluster.displayTitle}`}
                          isIndeterminate={someClusterSelected}
                          isSelected={allClusterSelected}
                          variant="secondary"
                          onChange={(checked) => onToggleClusterSelection(selectableIds, checked)}
                        >
                          <Checkbox.Content>
                            <Checkbox.Control className="border border-border">
                              <Checkbox.Indicator />
                            </Checkbox.Control>
                          </Checkbox.Content>
                        </Checkbox>
                      ) : null}

                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="
                              inline-flex shrink-0 items-center rounded-sm bg-surface px-1 py-0.5
                              text-2xs font-medium text-muted ring-1 ring-border/70
                            "
                          >
                            {CONTENT_TYPE_SHORT_LABELS[cluster.contentType]}
                          </span>
                          <TruncatedText
                            className="text-xs font-semibold text-foreground"
                            text={cluster.displayTitle}
                            wrapperClassName="min-w-0 flex-1"
                          />
                        </div>
                        <div
                          className="
                            flex flex-wrap items-center gap-1.5 text-2xs text-muted tabular-nums
                          "
                        >
                          <span>{cluster.units.length} 话</span>
                          <span>·</span>
                          <span>{formatByteSize(cluster.totalSize)}</span>
                          {cluster.totalFlaggedCount > 0 ? (
                            <span className="font-medium text-warning">
                              · 尾页 {cluster.totalFlaggedCount}
                            </span>
                          ) : null}
                          {clusterExpiry.urgent ? (
                            <Tooltip delay={150}>
                              <Tooltip.Trigger
                                className={cn(
                                  'inline-flex items-center gap-0.5 font-medium',
                                  clusterExpiry.tone === 'danger' ? 'text-danger' : 'text-warning',
                                )}
                                role="presentation"
                                tabIndex={-1}
                              >
                                <Clock aria-hidden="true" className="size-3" strokeWidth={1.75} />
                                <span>{clusterExpiry.label}</span>
                              </Tooltip.Trigger>
                              <Tooltip.Content showArrow>
                                <Tooltip.Arrow />
                                <p className="text-xs tabular-nums">
                                  最早过期：{formatSiteDateTime(cluster.earliestExpiresAt)}
                                </p>
                              </Tooltip.Content>
                            </Tooltip>
                          ) : null}
                        </div>
                      </div>

                      {!cluster.bound && !cluster.isUnclassified && selectableUnits.length > 0 ? (
                        <button
                          className="
                            shrink-0 rounded-md bg-warning-soft/80 px-1.5 py-1 text-2xs font-medium
                            text-warning-soft-foreground transition-colors
                            hover:bg-warning-soft
                            focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                          "
                          type="button"
                          onClick={() => onClaimUnits(selectableUnits)}
                        >
                          认领
                        </button>
                      ) : cluster.bound && hasPromotableInCluster ? (
                        <button
                          className="
                            shrink-0 rounded-md bg-accent-soft px-1.5 py-1 text-2xs font-medium
                            text-accent-soft-foreground transition-colors
                            hover:bg-accent-soft/80
                            focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                          "
                          type="button"
                          onClick={() =>
                            onPromoteUnits(cluster.workId, cluster.displayTitle, selectableUnits)
                          }
                        >
                          转正
                        </button>
                      ) : null}
                    </div>

                    {!collapsed ? (
                      <div className="flex flex-col divide-y divide-separator/60">
                        {cluster.units.map((unit) => {
                          const isActive = unit.id === activeUnitId;
                          const isReady = unit.status === StagingUnitStatus.Ready;
                          const isSelected = selectedUnitIds.has(unit.id);
                          const expiry = describeStagingExpiry(unit.expiresAt);
                          const statusMeta = STAGING_STATUS_META[unit.status];
                          const previewUrl =
                            unit.contentType === ContentType.Manga &&
                            unit.previewUrl !== null &&
                            !failedPreviewUrls.has(unit.previewUrl)
                              ? unit.previewUrl
                              : null;

                          return (
                            <div
                              key={unit.id}
                              className={cn(
                                'flex items-center gap-2 px-2.5 py-2 transition-colors',
                                isActive ? 'bg-accent-soft/65' : 'hover:bg-surface-secondary/50',
                              )}
                              data-active={isActive ? 'true' : 'false'}
                              data-testid={`staging-queue-item-${unit.id}`}
                            >
                              {isReady ? (
                                <Checkbox
                                  aria-label={`选择暂存话 ${unit.title}`}
                                  isSelected={isSelected}
                                  variant="secondary"
                                  onChange={(checked) => onToggleUnitSelection(unit.id, checked)}
                                >
                                  <Checkbox.Content>
                                    <Checkbox.Control className="border border-border">
                                      <Checkbox.Indicator />
                                    </Checkbox.Control>
                                  </Checkbox.Content>
                                </Checkbox>
                              ) : null}

                              <button
                                aria-current={isActive ? 'true' : undefined}
                                className="
                                  flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left
                                  focus-visible:ring-2 focus-visible:ring-focus
                                  focus-visible:outline-none
                                "
                                type="button"
                                onClick={() => onSelectUnit(unit.id)}
                                onFocus={() => {
                                  if (isReady) {
                                    scheduleUnitPrefetch(unit.id, true);
                                  }
                                }}
                                onPointerEnter={() => {
                                  if (isReady) {
                                    scheduleUnitPrefetch(unit.id);
                                  }
                                }}
                                onPointerLeave={cancelScheduledPrefetch}
                              >
                                <span
                                  className="
                                    flex h-11 w-8.5 shrink-0 items-center justify-center
                                    overflow-hidden rounded-md border border-border/70
                                    bg-surface-secondary text-muted
                                  "
                                >
                                  {previewUrl !== null ? (
                                    <img
                                      alt={unit.title}
                                      className="size-full object-cover"
                                      decoding="async"
                                      loading="lazy"
                                      src={previewUrl}
                                      onError={() => markPreviewFailed(previewUrl)}
                                    />
                                  ) : unit.contentType === ContentType.Novel ? (
                                    <FileText
                                      aria-hidden="true"
                                      className="size-4 opacity-75"
                                      strokeWidth={1.6}
                                    />
                                  ) : (
                                    <BookOpen
                                      aria-hidden="true"
                                      className="size-4 opacity-75"
                                      strokeWidth={1.6}
                                    />
                                  )}
                                </span>

                                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                  <span className="flex items-center gap-1.5">
                                    <TruncatedText
                                      className={cn(
                                        'text-xs font-medium',
                                        isActive
                                          ? 'text-accent-soft-foreground'
                                          : 'text-foreground',
                                      )}
                                      text={unit.title}
                                      wrapperClassName="min-w-0 flex-1"
                                    />
                                    {unit.targetChapterId !== null ? (
                                      <StatusBadge className="shrink-0" tone="accent">
                                        替换
                                      </StatusBadge>
                                    ) : null}
                                  </span>

                                  <span
                                    className="
                                      flex flex-wrap items-center gap-1.5 text-2xs text-muted
                                      tabular-nums
                                    "
                                  >
                                    <span>{formatStagingUnitSize(unit)}</span>
                                    {unit.flaggedCount > 0 ? (
                                      <span
                                        className="
                                          inline-flex items-center gap-0.5 font-medium text-warning
                                        "
                                        data-testid={`staging-flagged-dot-${unit.id}`}
                                      >
                                        <AlertTriangle
                                          aria-hidden="true"
                                          className="size-3"
                                          strokeWidth={1.75}
                                        />
                                        尾页×{unit.flaggedCount}
                                      </span>
                                    ) : null}
                                    {unit.status !== StagingUnitStatus.Ready ? (
                                      <StatusBadge tone={statusMeta.tone}>
                                        {statusMeta.label}
                                      </StatusBadge>
                                    ) : expiry.urgent ? (
                                      <span
                                        className={cn(
                                          'font-medium',
                                          expiry.tone === 'danger' ? 'text-danger' : 'text-warning',
                                        )}
                                      >
                                        {expiry.label}
                                      </span>
                                    ) : null}
                                  </span>
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </section>
                );
              })
            )}
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10">
          <MotionFloatBar
            className="
              pointer-events-auto flex flex-col gap-2 rounded-2xl border border-accent/30 bg-surface
              p-2.5 shadow-overlay
            "
            testId="staging-selection-float-bar"
            visible={selectedUnits.length > 0}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground tabular-nums">
                已选 {selectedUnits.length} 话
              </span>
              <button
                aria-label="清空多选"
                className="
                  inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-2xs text-muted
                  hover:bg-surface-secondary hover:text-foreground
                  focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                "
                type="button"
                onClick={onClearSelection}
              >
                <X aria-hidden="true" className="size-3" strokeWidth={1.75} />
                清空
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                isDisabled={!sameContentType}
                size="sm"
                type="button"
                variant="secondary"
                onPress={() => onClaimUnits(selectedReadyUnits)}
              >
                <Link2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                批量认领
              </Button>
              <Button
                isDisabled={!hasPromotableSelected}
                size="sm"
                type="button"
                variant="primary"
                onPress={() => {
                  if (firstSelectedReady !== undefined && firstSelectedReady.workId !== null) {
                    onPromoteUnits(
                      firstSelectedReady.workId,
                      firstSelectedReady.workTitle ?? `作品 #${firstSelectedReady.workId}`,
                      selectedReadyUnits,
                    );
                  }
                }}
              >
                <Rocket aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                批量转正入库
              </Button>
              <Button
                size="sm"
                type="button"
                variant="danger-soft"
                onPress={() => onDiscardUnits(selectedUnits)}
              >
                <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                放弃
              </Button>
            </div>
          </MotionFloatBar>
        </div>
      </div>

      {total > STAGING_PAGE_LIMIT ? (
        <div className="shrink-0 border-t border-separator/80 bg-surface px-3 py-2">
          <Pagination className="w-full justify-between gap-2" size="sm">
            <Pagination.Summary className="text-2xs text-muted tabular-nums">
              第 {page} / {pageCount} 页
            </Pagination.Summary>
            <Pagination.Content>
              <Pagination.Item>
                <Pagination.Previous
                  aria-label="上一页"
                  isDisabled={page <= 1}
                  onPress={() => onPageChange(page - 1)}
                >
                  <Pagination.PreviousIcon />
                </Pagination.Previous>
              </Pagination.Item>
              <Pagination.Item>
                <Pagination.Next
                  aria-label="下一页"
                  isDisabled={page >= pageCount}
                  onPress={() => onPageChange(page + 1)}
                >
                  <Pagination.NextIcon />
                </Pagination.Next>
              </Pagination.Item>
            </Pagination.Content>
          </Pagination>
        </div>
      ) : null}
    </aside>
  );
};
