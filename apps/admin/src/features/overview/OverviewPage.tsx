import type { Key } from '@heroui/react';
import { ListBox, Select } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';

import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { AnalyticsDateFilterBar } from '@/features/analytics/AnalyticsDateFilterBar';
import { toNormalizedDateSearchPatch } from '@/features/analytics/date-range';
import type { WorkStudioSearch } from '@/features/works/search';
import type { EnumOption } from '@/features/works/work-display';
import { CONTENT_TYPE_OPTIONS, LENGTH_TYPE_OPTIONS } from '@/features/works/work-display';
import { ContentTypeSchema, LengthTypeSchema } from '@moelian/contracts/common';

import { HotKeywordsCard } from './HotKeywordsCard';
import { OverviewMetricBand } from './OverviewMetricBand';
import { OverviewTodoStrip } from './OverviewTodoStrip';
import { OverviewTrendCard } from './OverviewTrendCard';
import { OverviewWorkRankingCard } from './OverviewWorkRankingCard';
import { RecentFeedbackCard } from './RecentFeedbackCard';
import type { OverviewSearch } from './search';
import { buildOverviewPageQueries, OVERVIEW_WORKS_PAGE_SIZE } from './search';

interface OverviewEnumSelectProps<TValue extends string> {
  ariaLabel: string;
  placeholder: string;
  value: TValue | undefined;
  options: ReadonlyArray<EnumOption<TValue>>;
  parseKey: (key: Key | null) => TValue | undefined;
  onSelect: (nextValue: TValue | undefined) => void;
}

const OverviewEnumSelect = <TValue extends string>({
  ariaLabel,
  placeholder,
  value,
  options,
  parseKey,
  onSelect,
}: OverviewEnumSelectProps<TValue>) => (
  <Select
    aria-label={ariaLabel}
    className="w-32"
    placeholder={placeholder}
    value={value ?? null}
    variant="secondary"
    onChange={(key) => onSelect(parseKey(key))}
    onClear={() => onSelect(undefined)}
  >
    <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
      <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
      <Select.ClearButton />
      <Select.Indicator />
    </Select.Trigger>
    <Select.Popover>
      <ListBox>
        {options.map((option) => (
          <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
            {option.label}
            <ListBox.ItemIndicator />
          </ListBox.Item>
        ))}
      </ListBox>
    </Select.Popover>
  </Select>
);

export const OverviewPage = () => {
  const search = useSearch({ from: '/_authenticated/' });
  const navigate = useNavigate({ from: '/' });

  const queries = buildOverviewPageQueries(search);
  const { resolvedRange } = queries;

  const overviewQuery = useQuery({
    ...queries.overview,
    placeholderData: keepPreviousData,
  });

  const pulseQuery = useQuery(queries.pulse);

  const worksQuery = useQuery({
    ...queries.works,
    placeholderData: keepPreviousData,
  });

  const hotRankingsQuery = useQuery({
    ...queries.hotRankings,
    enabled: search.rankingView === 'hot',
    placeholderData: keepPreviousData,
  });

  const feedbacksQuery = useQuery(queries.recentFeedbacks);

  const handleOpenWork = (workId: number, linkSearch: WorkStudioSearch): void => {
    void navigate({
      to: '/works/$workId',
      params: { workId: String(workId) },
      search: linkSearch,
    });
  };

  const isRefreshing =
    overviewQuery.isFetching ||
    pulseQuery.isFetching ||
    worksQuery.isFetching ||
    (search.rankingView === 'hot' && hotRankingsQuery.isFetching) ||
    feedbacksQuery.isFetching;

  const handleRefreshAll = (): void => {
    const tasks: Array<Promise<unknown>> = [
      overviewQuery.refetch(),
      pulseQuery.refetch(),
      worksQuery.refetch(),
      feedbacksQuery.refetch(),
    ];
    if (search.rankingView === 'hot') {
      tasks.push(hotRankingsQuery.refetch());
    }
    void Promise.all(tasks);
  };

  const updateOverviewSearch = (patch: Partial<OverviewSearch>): void => {
    void navigate({
      search: {
        ...search,
        ...toNormalizedDateSearchPatch(resolvedRange),
        ...patch,
      },
      replace: true,
    });
  };

  const extraFilters = (
    <>
      <OverviewEnumSelect
        ariaLabel="按作品类型筛选"
        options={CONTENT_TYPE_OPTIONS}
        parseKey={(key) => {
          const parsed = ContentTypeSchema.safeParse(key);
          return parsed.success ? parsed.data : undefined;
        }}
        placeholder="全部类型"
        value={search.contentType}
        onSelect={(contentType) => updateOverviewSearch({ contentType, page: 1 })}
      />

      <OverviewEnumSelect
        ariaLabel="按作品篇幅筛选"
        options={LENGTH_TYPE_OPTIONS}
        parseKey={(key) => {
          const parsed = LengthTypeSchema.safeParse(key);
          return parsed.success ? parsed.data : undefined;
        }}
        placeholder="全部篇幅"
        value={search.lengthType}
        onSelect={(lengthType) => updateOverviewSearch({ lengthType, page: 1 })}
      />
    </>
  );

  const overviewFailedWithoutData = overviewQuery.isError && overviewQuery.data === undefined;

  return (
    <WorkspaceShell
      bodyInnerClassName="flex flex-col gap-5"
      maxWidth="wide"
      toolbar={
        <AnalyticsDateFilterBar
          bare
          extraFilters={extraFilters}
          range={resolvedRange}
          refreshing={isRefreshing}
          rightSlot={
            <OverviewTodoStrip
              pulse={pulseQuery.data}
              pulseError={pulseQuery.isError ? pulseQuery.error : undefined}
              pulseLoading={pulseQuery.isPending}
              onRetryPulse={() => void pulseQuery.refetch()}
            />
          }
          onDateRangeChange={(next) => {
            void navigate({
              search: {
                ...search,
                preset: next.preset,
                start: next.preset === 'custom' ? next.start : undefined,
                end: next.preset === 'custom' ? next.end : undefined,
                page: 1,
              },
              replace: true,
            });
          }}
          onRefresh={handleRefreshAll}
        />
      }
    >
      <OverviewMetricBand
        error={overviewQuery.isError ? overviewQuery.error : undefined}
        isPlaceholderData={overviewQuery.isPlaceholderData}
        loading={overviewQuery.isPending}
        overview={overviewQuery.data?.overview}
        trend={overviewQuery.data?.trend}
        onRetry={() => void overviewQuery.refetch()}
      />

      <div
        className="
          grid grid-cols-1 gap-5
          @6xl:grid-cols-[minmax(0,1fr)_316px]
        "
      >
        <div className="flex min-w-0 flex-col gap-5">
          {overviewFailedWithoutData ? null : (
            <OverviewTrendCard
              loading={overviewQuery.isPending}
              overview={overviewQuery.data?.overview}
              trend={overviewQuery.data?.trend ?? []}
            />
          )}

          <OverviewWorkRankingCard
            error={worksQuery.isError ? worksQuery.error : undefined}
            hotError={hotRankingsQuery.isError ? hotRankingsQuery.error : undefined}
            hotLoading={hotRankingsQuery.isPending || hotRankingsQuery.isFetching}
            hotPeriod={search.hotPeriod}
            hotRankings={hotRankingsQuery.data}
            items={worksQuery.data?.items ?? []}
            loading={worksQuery.isPending || worksQuery.isFetching}
            order={search.order}
            page={search.page}
            pageSize={OVERVIEW_WORKS_PAGE_SIZE}
            range={resolvedRange}
            rankingView={search.rankingView}
            sort={search.sort}
            total={worksQuery.data?.total ?? 0}
            onHotPeriodChange={(hotPeriod) => updateOverviewSearch({ hotPeriod })}
            onOpenWork={handleOpenWork}
            onPageChange={(nextPage) => updateOverviewSearch({ page: nextPage })}
            onRankingViewChange={(rankingView) => updateOverviewSearch({ rankingView })}
            onRetry={() => void worksQuery.refetch()}
            onRetryHot={() => void hotRankingsQuery.refetch()}
            onSortingChange={(nextSort, nextOrder) =>
              updateOverviewSearch({
                sort: nextSort,
                order: nextOrder,
                page: 1,
              })
            }
          />
        </div>

        <div
          className="
            grid min-w-0 grid-cols-1 gap-5
            @2xl:grid-cols-2
            @6xl:flex @6xl:flex-col
          "
        >
          <RecentFeedbackCard
            error={feedbacksQuery.isError ? feedbacksQuery.error : undefined}
            items={feedbacksQuery.data?.items ?? []}
            loading={feedbacksQuery.isPending}
            onRetry={() => void feedbacksQuery.refetch()}
          />

          {overviewFailedWithoutData ? null : (
            <HotKeywordsCard
              keywords={overviewQuery.data?.hotKeywords ?? []}
              loading={overviewQuery.isPending}
            />
          )}
        </div>
      </div>
    </WorkspaceShell>
  );
};
