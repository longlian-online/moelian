import { Button, Card, SearchField, Skeleton, Switch } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Mail, RotateCw } from 'lucide-react';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { PaginationBar } from '@/components/PaginationBar';
import { StatusBadge } from '@/components/StatusBadge';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { useDebouncedSearchValue } from '@/hooks/useDebouncedSearchValue';
import { cn } from '@/lib/tv';

import { FeedbackCard } from './FeedbackCard';
import { FeedbackDetailDialog } from './FeedbackDetailDialog';
import {
  buildFeedbackListQueryOptions,
  FEEDBACK_PAGE_SIZE,
  FEEDBACK_SEARCH_MAX_LENGTH,
} from './search';
import type { FeedbackSearchInput } from './search';

const SKELETON_CARD_COUNT = 6;

export const FeedbackPage = () => {
  const search = useSearch({ from: '/_authenticated/feedback' });
  const navigate = useNavigate({ from: '/feedback' });

  const onSearchChange = (next: FeedbackSearchInput, options?: { replace?: boolean }): void => {
    void navigate({ search: next, replace: options?.replace });
  };

  const [detailOpen, setDetailOpen] = useState(false);
  const [activeFeedbackId, setActiveFeedbackId] = useState<number | null>(null);
  const [draftQ, setDraftQ] = useDebouncedSearchValue(search.q, (nextQ) => {
    onSearchChange(
      {
        ...search,
        q: nextQ,
        page: 1,
      },
      { replace: true },
    );
  });

  const feedbackQuery = useQuery({
    ...buildFeedbackListQueryOptions(search),
    placeholderData: keepPreviousData,
  });

  const items = feedbackQuery.data?.items ?? [];
  const total = feedbackQuery.data?.total ?? 0;
  const activeFeedbackIndex =
    activeFeedbackId !== null ? items.findIndex((entry) => entry.id === activeFeedbackId) : -1;
  const activeFeedback = activeFeedbackIndex >= 0 ? (items[activeFeedbackIndex] ?? null) : null;
  const hasFilters = (search.q?.length ?? 0) > 0 || search.hasContact !== undefined;
  const isInitialLoading =
    (feedbackQuery.isPending || feedbackQuery.isFetching) && items.length === 0;
  const isRefetching = feedbackQuery.isFetching && items.length > 0;
  const hasErrorWithoutData =
    !feedbackQuery.isFetching && feedbackQuery.error !== null && items.length === 0;

  const footerPagination =
    total > 0 || isInitialLoading ? (
      <PaginationBar
        loading={isInitialLoading}
        page={search.page}
        pageSize={FEEDBACK_PAGE_SIZE}
        total={total}
        unitLabel="封来信"
        onPageChange={(nextPage) =>
          onSearchChange({
            ...search,
            page: nextPage,
          })
        }
      />
    ) : undefined;

  return (
    <WorkspaceShell
      footer={footerPagination}
      maxWidth="4xl"
      toolbar={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
            <SearchField
              aria-label="搜索读者来信"
              className="
                w-full
                sm:max-w-sm sm:flex-1
              "
              name="feedback-search"
              value={draftQ}
              variant="secondary"
              onChange={setDraftQ}
            >
              <SearchField.Group className="h-8 min-h-8">
                <SearchField.SearchIcon />
                <SearchField.Input
                  className="text-xs"
                  maxLength={FEEDBACK_SEARCH_MAX_LENGTH}
                  placeholder="搜索来信正文或联系方式…"
                />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>

            <Switch
              isSelected={search.hasContact === true}
              size="sm"
              onChange={(selected) =>
                onSearchChange({
                  ...search,
                  q: draftQ.trim() || undefined,
                  hasContact: selected ? true : undefined,
                  page: 1,
                })
              }
            >
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <span className="text-xs font-medium text-foreground">仅看留有联系方式</span>
              </Switch.Content>
            </Switch>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <StatusBadge
              className="min-w-20 justify-center whitespace-nowrap tabular-nums"
              tone="neutral"
            >
              {feedbackQuery.data === undefined ? '—' : `共 ${total} 封来信`}
            </StatusBadge>
            <Button
              isDisabled={feedbackQuery.isFetching}
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => void feedbackQuery.refetch()}
            >
              <RotateCw
                aria-hidden="true"
                className={cn('size-3.5', feedbackQuery.isFetching && 'animate-spin')}
                strokeWidth={1.75}
              />
              刷新
            </Button>
          </div>
        </div>
      }
    >
      {hasErrorWithoutData ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState error={feedbackQuery.error} onRetry={() => void feedbackQuery.refetch()} />
        </Card>
      ) : isInitialLoading ? (
        <div className="flex flex-col gap-3.5" data-testid="feedback-skeleton-list">
          {Array.from({ length: SKELETON_CARD_COUNT }, (_, index) => (
            <Card
              key={`feedback-skeleton-${index}`}
              className="gap-0 overflow-hidden border border-border/80 bg-surface p-0"
            >
              <div
                className="
                  flex min-h-13 items-center justify-between gap-3 border-b border-separator/70
                  bg-surface-secondary/30 px-4 py-2.5
                "
              >
                <Skeleton className="h-4 w-36 rounded-md" />
                <Skeleton className="h-8 w-28 rounded-lg" />
              </div>
              <div className="flex flex-col gap-2 px-4 py-3.5">
                <Skeleton className="h-4 w-full rounded-md" />
                <Skeleton className="h-4 w-3/4 rounded-md" />
              </div>
            </Card>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card className="border border-border/80 bg-surface">
          <EmptyState
            action={
              hasFilters ? (
                <Button
                  size="sm"
                  type="button"
                  variant="secondary"
                  onPress={() => onSearchChange({})}
                >
                  清空筛选
                </Button>
              ) : undefined
            }
            description={hasFilters ? '换个关键词或关闭联系方式筛选试试' : '还没有收到新的读者来信'}
            icon={<Mail aria-hidden="true" className="size-5" strokeWidth={1.5} />}
            title={hasFilters ? '暂无匹配的来信' : '信箱暂时是空的'}
          />
        </Card>
      ) : (
        <div
          aria-busy={isRefetching || undefined}
          className={cn(
            'flex flex-col gap-3.5 transition-opacity duration-state',
            isRefetching ? 'opacity-60' : 'opacity-100',
          )}
        >
          {items.map((item) => (
            <FeedbackCard
              key={item.id}
              item={item}
              onOpenDetail={(selected) => {
                setActiveFeedbackId(selected.id);
                setDetailOpen(true);
              }}
            />
          ))}
        </div>
      )}

      <FeedbackDetailDialog
        canNext={activeFeedbackIndex >= 0 && activeFeedbackIndex < items.length - 1}
        canPrev={activeFeedbackIndex > 0}
        isOpen={detailOpen}
        item={activeFeedback}
        positionLabel={
          activeFeedbackIndex >= 0
            ? `本页第 ${activeFeedbackIndex + 1} / ${items.length} 封`
            : undefined
        }
        onNext={() => {
          const next = items[activeFeedbackIndex + 1];
          if (next !== undefined) {
            setActiveFeedbackId(next.id);
          }
        }}
        onOpenChange={setDetailOpen}
        onPrev={() => {
          const prev = items[activeFeedbackIndex - 1];
          if (prev !== undefined) {
            setActiveFeedbackId(prev.id);
          }
        }}
      />
    </WorkspaceShell>
  );
};
