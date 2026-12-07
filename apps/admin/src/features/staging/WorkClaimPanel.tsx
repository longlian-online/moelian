import { Button, Checkbox, SearchField, Skeleton, Spinner, toast } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Check, Link2, Plus, SearchX, X } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkCover } from '@/components/WorkCover';
import { CONTENT_TYPE_LABELS, PUBLISH_STATUS_META } from '@/features/works/work-display';
import { orpc } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { useDebouncedSearchValue } from '@/lib/ui-hooks';
import { SortOrder } from '@moelian/contracts/common';
import type { ContentType, SuggestedWorkMeta } from '@moelian/contracts/common';

import { bindStagingUnitsToWork, invalidateStagingCaches } from './staging-helpers';
import type { StagingBindTarget } from './staging-helpers';

const CANDIDATE_LIMIT = 6;
const CANDIDATE_CHAPTER_STALE_TIME_MS = 60_000;
const SKELETON_ROWS = [1, 2, 3] as const;

export interface BoundWorkSummary {
  readonly id: number;
  readonly title: string;
}

export interface WorkClaimPanelProps {
  readonly contentType: ContentType;
  readonly targetUnits: ReadonlyArray<StagingBindTarget>;
  readonly clusterUnits?: ReadonlyArray<StagingBindTarget>;
  readonly suggestedMeta?: SuggestedWorkMeta | null;
  readonly currentWorkId?: number | null;
  readonly onBeforeBind?: (
    selectedUnits: ReadonlyArray<StagingBindTarget>,
  ) => Promise<ReadonlyArray<StagingBindTarget> | null>;
  readonly onBindingChange?: (binding: boolean) => void;
  readonly onBound: (work: BoundWorkSummary) => void;
  readonly onOpenQuickCreate: (selectedUnits: ReadonlyArray<StagingBindTarget>) => void;
  readonly onClose?: () => void;
}

interface CandidateLatestChapterHintProps {
  readonly workId: number;
  readonly totalChapterCount: number;
}

// TODO(admin, staging-work-latest-chapter): 契约在 AdminWorkListItem 补齐最新章节摘要后移除此处逐部懒查
const CandidateLatestChapterHint = ({
  workId,
  totalChapterCount,
}: CandidateLatestChapterHintProps) => {
  const latestQuery = useQuery({
    ...orpc.admin.chapters.list.queryOptions({
      input: {
        params: { workId },
        query: { order: SortOrder.desc },
      },
    }),
    enabled: totalChapterCount > 0,
    staleTime: CANDIDATE_CHAPTER_STALE_TIME_MS,
    retry: false,
  });

  if (totalChapterCount === 0) {
    return <span className="text-2xs text-muted">暂无已入库章节</span>;
  }

  const latest = latestQuery.data?.items[0];
  if (latest === undefined) {
    return latestQuery.isPending ? <Skeleton className="h-3.5 w-24 rounded-sm" /> : null;
  }

  return (
    <TruncatedText
      className="text-2xs text-accent-soft-foreground tabular-nums"
      text={`最新：#${latest.sortOrder} ${latest.title}`}
    />
  );
};

export const WorkClaimPanel = ({
  contentType,
  targetUnits,
  clusterUnits,
  suggestedMeta,
  currentWorkId = null,
  onBeforeBind,
  onBindingChange,
  onBound,
  onOpenQuickCreate,
  onClose,
}: WorkClaimPanelProps) => {
  const trimmedInitial = suggestedMeta?.workTitle?.trim() ?? '';
  const initialQuery = trimmedInitial.length > 0 ? trimmedInitial : undefined;
  const [committedQuery, setCommittedQuery] = useState<string | undefined>(initialQuery);
  const [draftQuery, setDraftQuery] = useDebouncedSearchValue(committedQuery, setCommittedQuery);
  const [includeClusterPeers, setIncludeClusterPeers] = useState(true);
  const [bindingWorkId, setBindingWorkId] = useState<number | null>(null);
  const [bindError, setBindError] = useState<string | null>(null);

  const hasClusterPeers = clusterUnits !== undefined && clusterUnits.length > targetUnits.length;
  const effectiveTargetUnits = hasClusterPeers && includeClusterPeers ? clusterUnits : targetUnits;

  const worksQuery = useQuery({
    ...orpc.admin.works.list.queryOptions({
      input: {
        query: {
          q: committedQuery,
          contentType,
          page: 1,
          limit: CANDIDATE_LIMIT,
        },
      },
    }),
    placeholderData: keepPreviousData,
  });

  const candidates = worksQuery.data?.items ?? [];
  const isBinding = bindingWorkId !== null;

  const handleBindWork = async (work: BoundWorkSummary): Promise<void> => {
    if (isBinding || effectiveTargetUnits.length === 0) {
      return;
    }
    setBindError(null);
    setBindingWorkId(work.id);
    onBindingChange?.(true);

    const preparedUnits =
      onBeforeBind !== undefined ? await onBeforeBind(effectiveTargetUnits) : effectiveTargetUnits;
    if (preparedUnits === null) {
      setBindingWorkId(null);
      onBindingChange?.(false);
      return;
    }

    const bindResult = await bindStagingUnitsToWork(preparedUnits, work.id);

    setBindingWorkId(null);
    onBindingChange?.(false);
    if (bindResult.sessionInvalidated) {
      return;
    }
    invalidateStagingCaches(queryClient, work.id);

    if (bindResult.successCount === 0) {
      setBindError(bindResult.firstError ?? '绑定归属作品失败，请刷新后重试');
      return;
    }
    if (bindResult.failedCount > 0) {
      toast.warning(
        `已绑定 ${bindResult.successCount} / ${preparedUnits.length} 话，其余项因状态变化未更新`,
      );
    } else {
      toast.success(
        preparedUnits.length > 1
          ? `已将 ${bindResult.successCount} 话绑定至《${work.title}》`
          : `已绑定至《${work.title}》`,
      );
    }
    onBound(work);
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-2xl border border-accent/25 bg-surface p-3.5 shadow-xs"
      data-testid="work-claim-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            认领归属作品（{CONTENT_TYPE_LABELS[contentType]} · 目标 {effectiveTargetUnits.length}{' '}
            话）
          </span>
          {suggestedMeta?.author || suggestedMeta?.group ? (
            <span className="text-2xs text-muted">
              识别元数据：
              {[suggestedMeta.author, suggestedMeta.group].filter(Boolean).join(' / ')}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            isDisabled={isBinding}
            size="sm"
            type="button"
            variant="primary"
            onPress={() => onOpenQuickCreate(effectiveTargetUnits)}
          >
            <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            带元数据就地新建作品
          </Button>
          {onClose !== undefined ? (
            <Button
              aria-label="收起作品认领面板"
              isDisabled={isBinding}
              isIconOnly
              size="sm"
              type="button"
              variant="ghost"
              onPress={onClose}
            >
              <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            </Button>
          ) : null}
        </div>
      </div>

      {hasClusterPeers ? (
        <Checkbox
          isDisabled={isBinding}
          isSelected={includeClusterPeers}
          variant="secondary"
          onChange={setIncludeClusterPeers}
        >
          <Checkbox.Content className="flex items-center gap-1.5">
            <Checkbox.Control className="border border-border">
              <Checkbox.Indicator />
            </Checkbox.Control>
            <span className="text-xs text-muted tabular-nums">
              同时认领同建议书名的其余 {clusterUnits.length - targetUnits.length} 话（共{' '}
              {clusterUnits.length} 话）
            </span>
          </Checkbox.Content>
        </Checkbox>
      ) : null}

      <SearchField
        aria-label="搜索书库匹配作品"
        className="w-full"
        name="staging-claim-work-search"
        value={draftQuery}
        variant="secondary"
        onChange={setDraftQuery}
      >
        <SearchField.Group className="h-8 min-h-8">
          <SearchField.SearchIcon />
          <SearchField.Input className="text-xs" placeholder="输入书名、作者或汉化组搜索书库…" />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>

      {bindError !== null ? <FormAlertBanner message={bindError} /> : null}

      {worksQuery.isPending && candidates.length === 0 ? (
        <div
          className="
            grid grid-cols-1 gap-2
            sm:grid-cols-2
          "
        >
          {SKELETON_ROWS.map((row) => (
            <div
              key={row}
              className="flex items-center gap-2.5 rounded-xl border border-separator p-2"
            >
              <Skeleton className="h-14 w-10 shrink-0 rounded-md" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-2/3 rounded-sm" />
                <Skeleton className="h-3 w-1/2 rounded-sm" />
              </div>
            </div>
          ))}
        </div>
      ) : candidates.length === 0 ? (
        <div
          className="
            flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed
            border-border/80 bg-surface-secondary/35 px-4 py-5 text-center
          "
        >
          <SearchX aria-hidden="true" className="size-4 text-muted" strokeWidth={1.5} />
          <p className="text-xs font-medium text-foreground">
            书库暂无匹配的{CONTENT_TYPE_LABELS[contentType]}作品
          </p>
          <p className="text-2xs text-muted">
            可直接点击上方「带元数据就地新建作品」，建书后自动完成绑定。
          </p>
        </div>
      ) : (
        <div
          className={cn(
            `
              grid grid-cols-1 gap-2 transition-opacity
              sm:grid-cols-2
            `,
            worksQuery.isPlaceholderData ? 'opacity-65' : 'opacity-100',
          )}
        >
          {candidates.map((work) => {
            const isCurrent = currentWorkId === work.id;
            const statusMeta = PUBLISH_STATUS_META[work.status];
            return (
              <div
                key={work.id}
                className={cn(
                  'flex items-center gap-2.5 rounded-xl border bg-surface-secondary/25 p-2',
                  isCurrent ? 'border-accent/45 bg-accent-soft/35' : 'border-separator',
                )}
                data-testid={`work-claim-candidate-${work.id}`}
              >
                <WorkCover alt={work.title} size="xs" src={work.coverUrl} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex items-center gap-1.5">
                    <TruncatedText
                      className="text-xs font-medium text-foreground"
                      text={work.title}
                      wrapperClassName="min-w-0 flex-1"
                    />
                    <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                  </div>
                  <p className="truncate text-2xs text-muted tabular-nums">
                    {work.author}
                    {work.group ? ` · ${work.group}` : ''} · {work.totalChapterCount} 话
                  </p>
                  <CandidateLatestChapterHint
                    totalChapterCount={work.totalChapterCount}
                    workId={work.id}
                  />
                </div>
                <Button
                  isDisabled={isBinding || isCurrent}
                  isPending={bindingWorkId === work.id}
                  size="sm"
                  type="button"
                  variant={isCurrent ? 'tertiary' : 'secondary'}
                  onPress={() => void handleBindWork({ id: work.id, title: work.title })}
                >
                  {({ isPending }) =>
                    isPending ? (
                      <Spinner color="current" size="sm" />
                    ) : isCurrent ? (
                      <>
                        <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        <span>已绑定</span>
                      </>
                    ) : (
                      <>
                        <Link2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        <span>绑定</span>
                      </>
                    )
                  }
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
