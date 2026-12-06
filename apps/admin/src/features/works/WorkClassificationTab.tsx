import { Button, Skeleton, toast, Tooltip } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { Check, Info, Plus, RotateCw, Tag, Vote, X } from 'lucide-react';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { confirm } from '@/stores/confirm.store';
import type {
  AdminWorkApplyTagBody,
  AdminWorkClassificationEndingItem,
  AdminWorkClassificationGenreItem,
  AdminWorkDetail,
} from '@moelian/contracts/admin';
import { splitClassificationTags } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { extractWorkErrorMessage, SERIAL_STATUS_LABELS } from './work-display';

const TAG_NOT_FOUND_CODE: AppErrorCode = 'TAG_NOT_FOUND';

export interface WorkClassificationTabProps {
  readonly workId: number;
}

export const WorkClassificationTab = ({ workId }: WorkClassificationTabProps) => {
  const [pendingTagId, setPendingTagId] = useState<number | null>(null);

  const summaryQuery = useQuery(
    orpc.admin.readerClassifications.summary.queryOptions({
      input: { params: { id: workId } },
    }),
  );

  const invalidateAfterApply = (): void => {
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.readerClassifications.summary.key({
        input: { params: { id: workId } },
      }),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.works.get.key({ input: { params: { id: workId } } }),
    });
    void queryClient.invalidateQueries({ queryKey: orpc.admin.works.list.key() });
    void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
  };

  const applyTagMutation = async (
    lockTagId: number,
    body: AdminWorkApplyTagBody,
    successMessage: string,
  ): Promise<void> => {
    if (pendingTagId !== null) {
      return;
    }
    setPendingTagId(lockTagId);
    const { data, error } = await safe(
      orpcClient.admin.works.applyTag({
        params: { id: workId },
        body,
      }),
    );
    setPendingTagId(null);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      const code = extractOrpcErrorCode(error);
      if (code === TAG_NOT_FOUND_CODE) {
        toast.warning(extractWorkErrorMessage(error, APP_ERRORS.TAG_NOT_FOUND.message));
        invalidateAfterApply();
        return;
      }
      toast.danger(extractWorkErrorMessage(error, '更新作品标签失败，请稍后重试'));
      return;
    }

    // 立即回填 works.get 缓存，防止用户切回「资料与标签」Tab 时读到陈旧标签列表。
    const workGetQueryKey = orpc.admin.works.get.queryKey({ input: { params: { id: workId } } });
    queryClient.setQueryData<AdminWorkDetail>(workGetQueryKey, (prev) =>
      prev !== undefined ? { ...prev, tags: data.tags } : prev,
    );
    invalidateAfterApply();
    toast.success(successMessage);
  };

  if (summaryQuery.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <div
          className="
            flex items-center justify-between gap-3 rounded-2xl border border-border/80 bg-surface
            px-4 py-3
          "
        >
          <div className="flex items-center gap-2">
            <Skeleton className="h-5 w-14 rounded-full" />
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
          <Skeleton className="h-8 w-20 rounded-lg" />
        </div>
        <div
          className="
            grid grid-cols-2 divide-y divide-separator/70 rounded-2xl border border-border/80
            bg-surface
            sm:grid-cols-4 sm:divide-x sm:divide-y-0
          "
        >
          {['all', 'first', 'serial', 'completed'].map((key) => (
            <div key={key} className="flex items-center justify-between px-4 py-3">
              <Skeleton className="h-3.5 w-16 rounded-md" />
              <Skeleton className="h-5 w-8 rounded-md" />
            </div>
          ))}
        </div>
        <Skeleton className="h-32 w-full rounded-2xl" />
        <Skeleton className="h-52 w-full rounded-2xl" />
      </div>
    );
  }

  if (summaryQuery.isError) {
    return <ErrorState error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} />;
  }

  const summary = summaryQuery.data;
  const { endingTags: officialEndings, genreTags: officialGenres } = splitClassificationTags(
    summary.officialTags,
  );
  const currentEnding = officialEndings[0] ?? null;

  const sortedGenres = summary.genres.toSorted((left, right) => right.total - left.total);

  const handleAdoptEnding = async (ending: AdminWorkClassificationEndingItem): Promise<void> => {
    if (ending.deleted || ending.adopted) {
      return;
    }
    if (currentEnding !== null && currentEnding.id !== ending.tagId) {
      const agreed = await confirm({
        title: '替换当前正式结局？',
        description: `本作当前正式结局为「${currentEnding.name}」，确认替换为「${ending.name}」吗？`,
        confirmLabel: '确认替换',
        tone: 'warning',
      });
      if (!agreed) {
        return;
      }
    }

    await applyTagMutation(
      ending.tagId,
      { action: 'setEnding', tagId: ending.tagId },
      `已将正式结局设为「${ending.name}」`,
    );
  };

  const handleClearEnding = async (tagId: number, name: string): Promise<void> => {
    await applyTagMutation(
      tagId,
      { action: 'setEnding', tagId: null },
      `已取消正式结局「${name}」`,
    );
  };

  const handleAddGenre = async (genre: AdminWorkClassificationGenreItem): Promise<void> => {
    if (genre.deleted || genre.adopted) {
      return;
    }
    await applyTagMutation(
      genre.tagId,
      { action: 'addGenre', tagId: genre.tagId },
      `已采纳「${genre.name}」为正式题材`,
    );
  };

  const handleRemoveGenre = async (tagId: number, name: string): Promise<void> => {
    await applyTagMutation(tagId, { action: 'removeGenre', tagId }, `已移除正式题材「${name}」`);
  };

  return (
    <div className="flex flex-col gap-4">
      <div
        className="
          flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80
          bg-surface px-4 py-3.5
        "
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge className="whitespace-nowrap" tone="neutral">
            {SERIAL_STATUS_LABELS[summary.serialStatus]}
          </StatusBadge>
          <span className="text-xs font-medium text-muted">当前正式标签</span>
          <Tooltip delay={150}>
            <Tooltip.Trigger
              aria-label="读者分类采纳口径说明"
              className="
                inline-flex size-4 items-center justify-center rounded-full text-muted/75
                transition-colors
                hover:text-foreground
              "
            >
              <Info aria-hidden="true" className="size-3.5" />
            </Tooltip.Trigger>
            <Tooltip.Content showArrow>
              <Tooltip.Arrow />
              <p className="max-w-56 text-xs/relaxed">
                读者投票仅作参考，正式标签严格由站务人工采纳，绝不自动覆盖。
              </p>
            </Tooltip.Content>
          </Tooltip>

          <div className="flex flex-wrap items-center gap-1.5">
            {currentEnding !== null ? (
              <span
                className="
                  inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft
                  px-2.5 py-0.5 text-xs font-medium text-accent-soft-foreground
                "
              >
                <span>结局：{currentEnding.name}</span>
                <button
                  aria-label={`取消正式结局 ${currentEnding.name}`}
                  className="
                    inline-flex size-4 items-center justify-center rounded-full transition-colors
                    hover:bg-accent/15
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                    disabled:opacity-50
                  "
                  disabled={pendingTagId !== null}
                  type="button"
                  onClick={() => void handleClearEnding(currentEnding.id, currentEnding.name)}
                >
                  <X aria-hidden="true" className="size-3" strokeWidth={2} />
                </button>
              </span>
            ) : (
              <span className="text-xs text-muted">暂未设定正式结局</span>
            )}

            {officialGenres.map((tag) => (
              <span
                key={tag.id}
                className="
                  inline-flex items-center gap-1 rounded-full border border-border/80
                  bg-surface-secondary/60 px-2.5 py-0.5 text-xs font-medium text-foreground
                "
              >
                <span>{tag.name}</span>
                <button
                  aria-label={`移除正式题材 ${tag.name}`}
                  className="
                    inline-flex size-4 items-center justify-center rounded-full text-muted
                    transition-colors
                    hover:bg-surface-secondary hover:text-foreground
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                    disabled:opacity-50
                  "
                  disabled={pendingTagId !== null}
                  type="button"
                  onClick={() => void handleRemoveGenre(tag.id, tag.name)}
                >
                  <X aria-hidden="true" className="size-3" strokeWidth={2} />
                </button>
              </span>
            ))}
          </div>
        </div>

        <Button
          className="whitespace-nowrap"
          isPending={summaryQuery.isFetching}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => void summaryQuery.refetch()}
        >
          <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          刷新汇总
        </Button>
      </div>

      <div
        className="
          grid grid-cols-2 divide-y divide-separator/70 rounded-2xl border border-border/80
          bg-surface
          @2xl:grid-cols-4 @2xl:divide-x @2xl:divide-y-0
        "
      >
        <div className="flex items-baseline justify-between gap-2 px-4 py-3">
          <span className="text-xs text-muted">有效提交总数</span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {summary.totals.all}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 px-4 py-3">
          <span className="text-xs text-muted">首章提交</span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {summary.totals.firstChapter}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 px-4 py-3">
          <span className="text-xs text-muted">连载末章提交</span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {summary.totals.serialLatestChapter}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 px-4 py-3">
          <span className="text-xs text-muted">已完结末章提交</span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {summary.totals.completedLastChapter}
          </span>
        </div>
      </div>

      <section className="flex flex-col gap-3 rounded-2xl border border-border/80 bg-surface p-4">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<Vote strokeWidth={1.75} />} size="sm" tone="accent" />
          <h3 className="text-sm font-semibold text-foreground">结局投票</h3>
          <StatusBadge className="whitespace-nowrap" tone="neutral">
            互斥单选
          </StatusBadge>
        </div>

        {summary.endings.length === 0 ? (
          <p className="py-3 text-xs text-muted">暂无结局投票项</p>
        ) : (
          <div
            className="
              grid grid-cols-1 gap-2.5
              sm:grid-cols-2
              lg:grid-cols-3
            "
          >
            {summary.endings.map((ending) => {
              const isBusy = pendingTagId === ending.tagId;
              const isLocked = pendingTagId !== null;
              return (
                <div
                  key={ending.tagId}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3',
                    ending.adopted
                      ? 'border-accent/35 bg-accent-soft/35'
                      : 'border-border/75 bg-background/40',
                  )}
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {ending.name}
                      </span>
                      {ending.deleted ? (
                        <StatusBadge className="whitespace-nowrap" tone="danger">
                          已删除
                        </StatusBadge>
                      ) : null}
                      {ending.adopted ? (
                        <StatusBadge className="whitespace-nowrap" tone="success">
                          当前正式结局
                        </StatusBadge>
                      ) : null}
                    </div>
                    <span className="text-xs text-muted tabular-nums">{ending.count} 票</span>
                  </div>

                  <div className="shrink-0">
                    {ending.adopted ? (
                      <Button
                        aria-label={`取消结局 ${ending.name}`}
                        className="min-w-26 whitespace-nowrap"
                        isDisabled={isLocked && !isBusy}
                        isPending={isBusy}
                        size="sm"
                        type="button"
                        variant="tertiary"
                        onPress={() => void handleClearEnding(ending.tagId, ending.name)}
                      >
                        取消设定
                      </Button>
                    ) : ending.deleted ? (
                      <Tooltip delay={150}>
                        <Tooltip.Trigger className="inline-flex" role="presentation">
                          <Button
                            aria-label={`将 ${ending.name} 设为正式结局`}
                            className="min-w-26 whitespace-nowrap"
                            isDisabled
                            size="sm"
                            type="button"
                            variant="secondary"
                          >
                            设为正式结局
                          </Button>
                        </Tooltip.Trigger>
                        <Tooltip.Content showArrow>
                          <Tooltip.Arrow />
                          <p className="text-xs">该结局标签已删除，不可设为正式结局</p>
                        </Tooltip.Content>
                      </Tooltip>
                    ) : (
                      <Button
                        aria-label={`将 ${ending.name} 设为正式结局`}
                        className="min-w-26 whitespace-nowrap"
                        isDisabled={isLocked && !isBusy}
                        isPending={isBusy}
                        size="sm"
                        type="button"
                        variant="secondary"
                        onPress={() => void handleAdoptEnding(ending)}
                      >
                        设为正式结局
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-border/80 bg-surface p-4">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<Tag strokeWidth={1.75} />} size="sm" tone="neutral" />
          <h3 className="text-sm font-semibold text-foreground">题材投票汇总</h3>
          <StatusBadge className="whitespace-nowrap tabular-nums" tone="neutral">
            {sortedGenres.length} 项
          </StatusBadge>
        </div>

        {sortedGenres.length === 0 ? (
          <EmptyState
            compact
            description="主站读者在首章或末章提交题材投票后，将在此按总票数降序汇总"
            title="暂无题材投票记录"
          />
        ) : (
          <div
            className="
              studio-scrollbar w-full min-w-0 overflow-x-auto rounded-xl border border-separator/80
            "
          >
            <table
              aria-label="读者题材投票汇总表"
              className="
                w-full min-w-150 table-fixed border-collapse text-left text-sm tabular-nums
              "
            >
              <colgroup>
                <col />
                <col style={{ width: '84px' }} />
                <col style={{ width: '84px' }} />
                <col style={{ width: '96px' }} />
                <col style={{ width: '108px' }} />
                <col style={{ width: '164px' }} />
              </colgroup>
              <thead>
                <tr
                  className="
                    border-b border-separator bg-surface-secondary/60 text-xs font-medium text-muted
                  "
                >
                  <th className="px-4 py-2.5 font-medium" scope="col">
                    题材标签
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium" scope="col">
                    总票数
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium" scope="col">
                    首章
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium" scope="col">
                    连载末章
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium" scope="col">
                    已完结末章
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium" scope="col">
                    采纳状态
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator/70">
                {sortedGenres.map((genre) => {
                  const isBusy = pendingTagId === genre.tagId;
                  const isLocked = pendingTagId !== null;
                  return (
                    <tr
                      key={genre.tagId}
                      className="
                        transition-colors
                        hover:bg-surface-secondary/40
                      "
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <TruncatedText
                            className="font-medium text-foreground"
                            text={genre.name}
                            wrapperClassName="min-w-0"
                          />
                          {genre.deleted ? (
                            <StatusBadge className="shrink-0 whitespace-nowrap" tone="danger">
                              已删除
                            </StatusBadge>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium text-foreground">
                        {genre.total}
                      </td>
                      <td className="px-3 py-2.5 text-right text-muted">{genre.firstChapter}</td>
                      <td className="px-3 py-2.5 text-right text-muted">
                        {genre.serialLatestChapter}
                      </td>
                      <td className="px-3 py-2.5 text-right text-muted">
                        {genre.completedLastChapter}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          {genre.adopted ? (
                            <>
                              <StatusBadge
                                className="whitespace-nowrap"
                                icon={
                                  <Check aria-hidden="true" className="size-3" strokeWidth={2} />
                                }
                                tone="success"
                              >
                                已采纳
                              </StatusBadge>
                              <Button
                                aria-label={`移除题材 ${genre.name}`}
                                className="whitespace-nowrap"
                                isDisabled={isLocked && !isBusy}
                                isPending={isBusy}
                                size="sm"
                                type="button"
                                variant="tertiary"
                                onPress={() => void handleRemoveGenre(genre.tagId, genre.name)}
                              >
                                移除
                              </Button>
                            </>
                          ) : genre.deleted ? (
                            <Tooltip delay={150}>
                              <Tooltip.Trigger className="inline-flex" role="presentation">
                                <Button
                                  aria-label={`采纳题材 ${genre.name}`}
                                  className="whitespace-nowrap"
                                  isDisabled
                                  size="sm"
                                  type="button"
                                  variant="secondary"
                                >
                                  <Plus
                                    aria-hidden="true"
                                    className="size-3.5"
                                    strokeWidth={1.75}
                                  />
                                  采纳
                                </Button>
                              </Tooltip.Trigger>
                              <Tooltip.Content showArrow>
                                <Tooltip.Arrow />
                                <p className="text-xs">该题材标签已删除，不可采纳</p>
                              </Tooltip.Content>
                            </Tooltip>
                          ) : (
                            <Button
                              aria-label={`采纳题材 ${genre.name}`}
                              className="whitespace-nowrap"
                              isDisabled={isLocked && !isBusy}
                              isPending={isBusy}
                              size="sm"
                              type="button"
                              variant="secondary"
                              onPress={() => void handleAddGenre(genre)}
                            >
                              <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                              采纳
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
