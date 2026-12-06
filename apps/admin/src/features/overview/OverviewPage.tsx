import { ListBox, Select } from '@heroui/react';
import type { Key } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChartColumn } from 'lucide-react';

import { IconBadge } from '@/components/IconBadge';
import { AnalyticsDateFilterBar } from '@/features/analytics/AnalyticsDateFilterBar';
import {
  resolveAnalyticsDateRange,
  toNormalizedDateSearchPatch,
} from '@/features/analytics/date-range';
import { CONTENT_TYPE_OPTIONS, LENGTH_TYPE_OPTIONS } from '@/features/works/work-display';
import type { EnumOption } from '@/features/works/work-display';
import type { WorkStudioSearch } from '@/features/works/work-search-params';
import { orpc } from '@/lib/orpc';
import { ContentTypeSchema, LengthTypeSchema } from '@moelian/contracts/common';

import { HotKeywordsCard } from './HotKeywordsCard';
import { OverviewMetricBand } from './OverviewMetricBand';
import { OverviewTrendCard } from './OverviewTrendCard';
import { OverviewWorkRankingCard } from './OverviewWorkRankingCard';
import { RecentFeedbackCard } from './RecentFeedbackCard';
import { DEFAULT_OVERVIEW_ORDER, DEFAULT_OVERVIEW_SORT, OVERVIEW_WORKS_PAGE_SIZE } from './search';
import type { OverviewSearch } from './search';

export interface OverviewPageViewProps {
  readonly search: OverviewSearch;
  readonly onSearchChange: (nextSearch: OverviewSearch) => void;
  readonly onOpenWork?: (workId: number, linkSearch: WorkStudioSearch) => void;
}

const RECENT_FEEDBACK_LIMIT = 5;

interface OverviewEnumSelectProps<TValue extends string> {
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly value: TValue | undefined;
  readonly options: ReadonlyArray<EnumOption<TValue>>;
  readonly parseKey: (key: Key | null) => TValue | undefined;
  readonly onSelect: (nextValue: TValue | undefined) => void;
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
    <Select.Trigger className="h-8 min-h-8 text-xs">
      <Select.Value className="truncate whitespace-nowrap" />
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

export const OverviewPageView = ({ search, onSearchChange, onOpenWork }: OverviewPageViewProps) => {
  const resolvedRange = resolveAnalyticsDateRange({
    preset: search.preset,
    start: search.start,
    end: search.end,
  });
  const effectiveSort = search.sort ?? DEFAULT_OVERVIEW_SORT;
  const effectiveOrder = search.order ?? DEFAULT_OVERVIEW_ORDER;
  const effectivePage = search.page ?? 1;

  const overviewQuery = useQuery(
    orpc.admin.analytics.overview.queryOptions({
      input: {
        query: {
          start: resolvedRange.start,
          end: resolvedRange.end,
          contentType: search.contentType,
          lengthType: search.lengthType,
        },
      },
    }),
  );

  const pulseQuery = useQuery(orpc.admin.analytics.pulse.queryOptions());

  const worksQuery = useQuery({
    ...orpc.admin.analytics.works.queryOptions({
      input: {
        query: {
          start: resolvedRange.start,
          end: resolvedRange.end,
          contentType: search.contentType,
          lengthType: search.lengthType,
          sort: effectiveSort,
          order: effectiveOrder,
          page: effectivePage,
          limit: OVERVIEW_WORKS_PAGE_SIZE,
        },
      },
    }),
    placeholderData: keepPreviousData,
  });

  const feedbacksQuery = useQuery(
    orpc.admin.feedbacks.list.queryOptions({
      input: {
        query: {
          page: 1,
          limit: RECENT_FEEDBACK_LIMIT,
        },
      },
    }),
  );

  const isRefreshing =
    overviewQuery.isFetching ||
    pulseQuery.isFetching ||
    worksQuery.isFetching ||
    feedbacksQuery.isFetching;

  const handleRefreshAll = (): void => {
    void Promise.all([
      overviewQuery.refetch(),
      pulseQuery.refetch(),
      worksQuery.refetch(),
      feedbacksQuery.refetch(),
    ]);
  };

  const updateOverviewSearch = (patch: Partial<OverviewSearch>): void => {
    onSearchChange({
      ...search,
      ...toNormalizedDateSearchPatch(resolvedRange),
      ...patch,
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
        onSelect={(contentType) => updateOverviewSearch({ contentType, page: undefined })}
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
        onSelect={(lengthType) => updateOverviewSearch({ lengthType, page: undefined })}
      />
    </>
  );

  const overviewFailedWithoutData = overviewQuery.isError && overviewQuery.data === undefined;

  return (
    <div
      className="
        mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6
        sm:px-6
        lg:px-8
      "
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<ChartColumn strokeWidth={1.75} />} size="sm" tone="accent" />
          <h2 className="text-lg font-semibold text-foreground">今日书房</h2>
        </div>

        <AnalyticsDateFilterBar
          extraFilters={extraFilters}
          range={resolvedRange}
          refreshing={isRefreshing}
          onDateRangeChange={(next) =>
            onSearchChange({
              ...search,
              preset: next.preset,
              start: next.preset === 'custom' ? next.start : undefined,
              end: next.preset === 'custom' ? next.end : undefined,
              page: undefined,
            })
          }
          onRefresh={handleRefreshAll}
        />
      </div>

      <OverviewMetricBand
        classificationCount={overviewQuery.data?.classificationCount ?? 0}
        error={overviewQuery.isError ? overviewQuery.error : undefined}
        loading={overviewQuery.isPending}
        overview={overviewQuery.data?.overview}
        pulse={pulseQuery.data}
        pulseError={pulseQuery.isError ? pulseQuery.error : undefined}
        onRetry={() => void overviewQuery.refetch()}
        onRetryPulse={() => void pulseQuery.refetch()}
      />

      <div
        className="
          grid grid-cols-1 gap-6
          xl:grid-cols-[minmax(0,1fr)_340px]
        "
      >
        <div className="flex min-w-0 flex-col gap-6">
          {overviewFailedWithoutData ? null : (
            <OverviewTrendCard
              loading={overviewQuery.isPending}
              trend={overviewQuery.data?.trend ?? []}
            />
          )}

          <OverviewWorkRankingCard
            error={worksQuery.isError ? worksQuery.error : undefined}
            items={worksQuery.data?.items ?? []}
            loading={worksQuery.isPending || worksQuery.isFetching}
            order={effectiveOrder}
            page={effectivePage}
            pageSize={OVERVIEW_WORKS_PAGE_SIZE}
            range={resolvedRange}
            sort={effectiveSort}
            total={worksQuery.data?.total ?? 0}
            onOpenWork={onOpenWork}
            onPageChange={(nextPage) =>
              updateOverviewSearch({ page: nextPage > 1 ? nextPage : undefined })
            }
            onRetry={() => void worksQuery.refetch()}
            onSortingChange={(nextSort, nextOrder) => {
              const isDefault =
                nextSort === DEFAULT_OVERVIEW_SORT && nextOrder === DEFAULT_OVERVIEW_ORDER;
              updateOverviewSearch({
                sort: isDefault ? undefined : nextSort,
                order: isDefault ? undefined : nextOrder,
                page: undefined,
              });
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-6">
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
    </div>
  );
};

export const OverviewPage = () => {
  const search = useSearch({ from: '/_authenticated/' });
  const navigate = useNavigate({ from: '/' });

  return (
    <OverviewPageView
      search={search}
      onOpenWork={(workId, linkSearch) => {
        void navigate({
          to: '/works/$workId',
          params: { workId: String(workId) },
          search: linkSearch,
        });
      }}
      onSearchChange={(nextSearch) => {
        void navigate({ search: nextSearch, replace: true });
      }}
    />
  );
};
