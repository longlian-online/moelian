import { Button, toast, Tooltip } from '@heroui/react';
import { safe } from '@orpc/client';
import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  Inbox,
  Rocket,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';

import { IconBadge } from '@/components/IconBadge';
import { MotionSize } from '@/components/motion/MotionSize';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { formatAdminUploadError, useUploadSnapshot } from '@/features/upload/engine';
import { isSessionInvalidatedError, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { confirm } from '@/stores/confirm.store';
import type { AdminStagingUnitListItem, AdminWorkDetail } from '@moelian/contracts/admin';
import { ContentType, formatSiteDateTime, PublishStatus } from '@moelian/contracts/common';

import { BatchPromoteDialog } from './BatchPromoteDialog';
import type { BatchPromoteRequest } from './BatchPromoteDialog';
import { DEFAULT_STAGING_SEARCH } from './search';
import {
  compareStagingUnits,
  describeStagingExpiry,
  formatStagingUnitSize,
  invalidateStagingCaches,
  WARNING_EXPIRY_HOURS,
} from './staging-helpers';

export interface WorkStagingSectionProps {
  readonly work: AdminWorkDetail;
  readonly items: ReadonlyArray<AdminStagingUnitListItem>;
  readonly total: number;
  readonly hasError: boolean;
  readonly onWorkPublished?: () => void;
}

export const WorkStagingSection = ({
  work,
  items,
  total,
  hasError,
  onWorkPublished,
}: WorkStagingSectionProps) => {
  const [expanded, setExpanded] = useState(false);
  const [promoteRequest, setPromoteRequest] = useState<BatchPromoteRequest | null>(null);
  const [discardingUnitId, setDiscardingUnitId] = useState<string | null>(null);
  const [failedPreviewUrls, setFailedPreviewUrls] = useState<ReadonlySet<string>>(() => new Set());

  const snapshot = useUploadSnapshot();
  const uploadingCount = snapshot.jobs.reduce((sum, job) => {
    if (
      job.workId !== work.id ||
      job.autoPromote ||
      (job.status !== 'queued' && job.status !== 'running' && job.status !== 'paused')
    ) {
      return sum;
    }
    const activeUnits = job.units.filter(
      (unit) =>
        unit.status !== 'ready' &&
        unit.status !== 'promoted' &&
        unit.status !== 'failed' &&
        unit.status !== 'cancelled',
    ).length;
    return sum + activeUnits;
  }, 0);

  const readyUnits = items.toSorted(compareStagingUnits);
  const totalReadyCount = Math.max(total, readyUnits.length);
  const isTruncated = totalReadyCount > readyUnits.length;
  const visible =
    !(hasError && readyUnits.length === 0 && uploadingCount === 0) &&
    (readyUnits.length > 0 || uploadingCount > 0);

  const promotableUnits = readyUnits.filter((unit) => unit.targetChapterId === null);
  const totalFlaggedCount = readyUnits.reduce((sum, unit) => sum + unit.flaggedCount, 0);
  const expiryDescriptors = readyUnits.map((unit) => describeStagingExpiry(unit.expiresAt));
  const hasUrgentExpiry = expiryDescriptors.some((item) => item.urgent);
  const hasCriticalExpiry = expiryDescriptors.some((item) => item.tone === 'danger');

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

  const handleDiscard = async (unit: AdminStagingUnitListItem): Promise<void> => {
    if (discardingUnitId !== null) {
      return;
    }
    const confirmed = await confirm({
      title: `放弃暂存话《${unit.title}》？`,
      description: '放弃后将从本作品待整理暂存中移除，不影响已正式入库的章节。',
      confirmLabel: '确认放弃',
      cancelLabel: '取消',
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }

    setDiscardingUnitId(unit.id);
    const { error } = await safe(
      orpcClient.admin.stagingUnits.discard({
        params: { id: unit.id },
      }),
    );
    setDiscardingUnitId(null);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(formatAdminUploadError(error, '放弃暂存话失败，请稍后重试'));
      return;
    }

    invalidateStagingCaches(queryClient, work.id);
    toast.success(`已放弃《${unit.title}》`);
  };

  return (
    <>
      <MotionSize axis="height" className="shrink-0">
        {visible ? (
          <section
            aria-label="单作待整理暂存"
            className="
              flex flex-col overflow-hidden rounded-2xl border border-accent/30 bg-accent-soft/35
            "
            data-testid="work-staging-banner"
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                <IconBadge
                  icon={<Inbox aria-hidden="true" className="size-4" strokeWidth={1.75} />}
                  size="sm"
                  tone="accent"
                />
                <span className="text-sm font-medium text-foreground tabular-nums">
                  待整理暂存（{totalReadyCount} 话就绪
                  {uploadingCount > 0 ? ` · ${uploadingCount} 话上传中` : ''}）
                </span>
                {totalFlaggedCount > 0 ? (
                  <StatusBadge tone="warning">含疑似尾页 ×{totalFlaggedCount}</StatusBadge>
                ) : null}
                {hasUrgentExpiry ? (
                  <StatusBadge tone={hasCriticalExpiry ? 'danger' : 'warning'}>
                    {WARNING_EXPIRY_HOURS} 小时内临期
                  </StatusBadge>
                ) : null}
                {isTruncated ? (
                  <Link
                    className="
                      inline-flex items-center gap-1 text-xs font-medium text-accent
                      underline-offset-2
                      hover:underline
                    "
                    search={{ ...DEFAULT_STAGING_SEARCH, q: work.title }}
                    to="/staging"
                  >
                    <span>去收稿台查看全部</span>
                    <ExternalLink aria-hidden="true" className="size-3" strokeWidth={1.75} />
                  </Link>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {readyUnits.length > 0 ? (
                  <Button
                    size="sm"
                    type="button"
                    variant="secondary"
                    onPress={() => setExpanded((prev) => !prev)}
                  >
                    {expanded ? (
                      <>
                        <ChevronUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        <span>收起</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        <span>展开清单</span>
                      </>
                    )}
                  </Button>
                ) : null}

                {promotableUnits.length > 0 ? (
                  <Button
                    size="sm"
                    type="button"
                    variant="primary"
                    onPress={() =>
                      setPromoteRequest({
                        workId: work.id,
                        workTitle: work.title,
                        workStatus: work.status,
                        units: readyUnits,
                      })
                    }
                  >
                    <Rocket aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    批量转正
                  </Button>
                ) : null}
              </div>
            </div>

            {expanded && readyUnits.length > 0 ? (
              <div
                className="
                  studio-scrollbar max-h-64 divide-y divide-separator/70 overflow-y-auto border-t
                  border-accent/20 bg-surface
                "
                data-testid="work-staging-list"
              >
                {readyUnits.map((unit) => {
                  const expiry = describeStagingExpiry(unit.expiresAt);
                  const previewUrl =
                    unit.contentType === ContentType.Manga &&
                    unit.previewUrl !== null &&
                    !failedPreviewUrls.has(unit.previewUrl)
                      ? unit.previewUrl
                      : null;

                  return (
                    <div
                      key={unit.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                      data-testid={`work-staging-item-${unit.id}`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <div
                          className="
                            flex h-10 w-8 shrink-0 items-center justify-center overflow-hidden
                            rounded-md border border-border/70 bg-surface-secondary text-muted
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
                              className="size-3.5 opacity-75"
                              strokeWidth={1.6}
                            />
                          ) : (
                            <BookOpen
                              aria-hidden="true"
                              className="size-3.5 opacity-75"
                              strokeWidth={1.6}
                            />
                          )}
                        </div>

                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <TruncatedText
                              className="text-xs font-medium text-foreground"
                              text={unit.title}
                              wrapperClassName="min-w-0 flex-1"
                            />
                            {unit.targetChapterId !== null ? (
                              <StatusBadge tone="accent">
                                替换章节 #{unit.targetChapterId}
                              </StatusBadge>
                            ) : null}
                            {unit.flaggedCount > 0 ? (
                              <span
                                className="
                                  inline-flex items-center gap-0.5 text-2xs font-medium text-warning
                                "
                              >
                                <AlertTriangle
                                  aria-hidden="true"
                                  className="size-3"
                                  strokeWidth={1.75}
                                />
                                尾页 ×{unit.flaggedCount}
                              </span>
                            ) : null}
                          </div>

                          <div
                            className="
                              flex flex-wrap items-center gap-2 text-2xs text-muted tabular-nums
                            "
                          >
                            <span>{formatStagingUnitSize(unit)}</span>
                            <span>·</span>
                            <Tooltip delay={150}>
                              <Tooltip.Trigger
                                className={cn(
                                  'inline-flex items-center gap-0.5',
                                  expiry.urgent
                                    ? expiry.tone === 'danger'
                                      ? 'font-medium text-danger'
                                      : 'font-medium text-warning'
                                    : null,
                                )}
                                role="presentation"
                                tabIndex={-1}
                              >
                                <Clock aria-hidden="true" className="size-3" strokeWidth={1.75} />
                                <span>{expiry.label}</span>
                              </Tooltip.Trigger>
                              <Tooltip.Content showArrow>
                                <Tooltip.Arrow />
                                <p className="text-xs tabular-nums">
                                  过期时间：{formatSiteDateTime(unit.expiresAt)}
                                </p>
                              </Tooltip.Content>
                            </Tooltip>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <Link
                          className="
                            inline-flex h-8 studio-press items-center gap-1 rounded-lg border
                            border-accent/30 bg-accent-soft/65 px-2.5 text-xs font-medium
                            text-accent-soft-foreground transition-colors
                            hover:bg-accent-soft
                          "
                          search={{ ...DEFAULT_STAGING_SEARCH, unitId: unit.id }}
                          to="/staging"
                        >
                          <span>前往收稿台整理</span>
                          <ExternalLink aria-hidden="true" className="size-3" strokeWidth={1.75} />
                        </Link>
                        <Button
                          isDisabled={discardingUnitId !== null}
                          isPending={discardingUnitId === unit.id}
                          size="sm"
                          type="button"
                          variant="tertiary"
                          onPress={() => void handleDiscard(unit)}
                        >
                          <Trash2
                            aria-hidden="true"
                            className="size-3.5 text-danger"
                            strokeWidth={1.75}
                          />
                          放弃
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        ) : null}
      </MotionSize>

      <BatchPromoteDialog
        request={promoteRequest}
        onClose={() => setPromoteRequest(null)}
        onPromoted={(result) => {
          if (
            work.status !== PublishStatus.Published &&
            result.workStatus === PublishStatus.Published
          ) {
            onWorkPublished?.();
          }
        }}
      />
    </>
  );
};
