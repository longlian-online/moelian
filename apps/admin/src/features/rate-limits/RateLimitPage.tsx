import { Button, Card, Tabs, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useSelector } from '@tanstack/react-form';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { BookOpen, RefreshCw, RotateCcw, Save } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { useDirtyLeaveBlocker } from '@/hooks/useDirtyLeaveBlocker';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { cn } from '@/lib/tv';
import { confirm } from '@/stores/confirm.store';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitMetricsOutput,
  AdminRateLimitVersionsOutput,
} from '@moelian/contracts/admin';
import type { PublicRateLimitConfig } from '@moelian/contracts/common';

import {
  areRateLimitConfigsEqual,
  configToRateLimitFormValues,
  diffRateLimitConfigs,
  RATE_LIMIT_CONFIG_FORM_ID,
  toRateLimitConfig,
  toRateLimitUpdateBody,
} from './rate-limit-form';
import { RateLimitConfigTab, RateLimitConfigTabSkeleton } from './RateLimitConfigTab';
import { RateLimitGuideDrawer } from './RateLimitGuideDrawer';
import { RateLimitMetricsTab } from './RateLimitMetricsTab';
import { RateLimitPublishDialog } from './RateLimitPublishDialog';
import { RateLimitVersionsTab } from './RateLimitVersionsTab';
import {
  buildRateLimitConfigQueryOptions,
  buildRateLimitMetricsQueryOptions,
  buildRateLimitVersionsQueryOptions,
  isRateLimitTab,
} from './search';
import type { RateLimitSearch, RateLimitSearchInput, RateLimitTab } from './search';
import { useRateLimitForm } from './useRateLimitForm';

interface RateLimitToolbarProps {
  tab: RateLimitTab;
  liveState: AdminRateLimitConfigState | undefined;
  isDirty: boolean;
  isRefreshing: boolean;
  onTabChange: (nextTab: RateLimitTab) => void;
  onRefreshMetrics: () => void;
  onOpenGuide?: () => void;
}

const RateLimitToolbar = ({
  tab,
  liveState,
  isDirty,
  isRefreshing,
  onTabChange,
  onRefreshMetrics,
  onOpenGuide,
}: RateLimitToolbarProps) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <Tabs
      className="w-fit max-w-full"
      selectedKey={tab}
      onSelectionChange={(nextKey) => {
        if (isRateLimitTab(nextKey) && nextKey !== tab) {
          onTabChange(nextKey);
        }
      }}
    >
      <Tabs.ListContainer>
        <Tabs.List aria-label="访问防护视图">
          <Tabs.Tab className="px-3.5 whitespace-nowrap" id="config">
            参数配置
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className="px-3.5 whitespace-nowrap" id="metrics">
            流量与拦截复盘
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className="px-3.5 whitespace-nowrap" id="versions">
            版本历史与回滚
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>

    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <StatusBadge
        className="min-w-20 justify-center whitespace-nowrap tabular-nums"
        dot={liveState !== undefined}
        tone={
          liveState === undefined
            ? 'neutral'
            : liveState.activeVersion !== null
              ? 'success'
              : 'neutral'
        }
      >
        {liveState === undefined
          ? '—'
          : liveState.activeVersion !== null
            ? `线上 v${liveState.activeVersion}`
            : '内置默认'}
      </StatusBadge>

      {isDirty ? (
        <StatusBadge className="whitespace-nowrap" tone="warning">
          草稿未发布
        </StatusBadge>
      ) : null}

      <Button
        isDisabled={liveState === undefined || onOpenGuide === undefined}
        size="sm"
        type="button"
        variant="ghost"
        onPress={onOpenGuide}
      >
        <BookOpen aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        <span>策略说明</span>
      </Button>

      <Button
        isDisabled={liveState === undefined}
        isPending={isRefreshing}
        size="sm"
        type="button"
        variant="secondary"
        onPress={onRefreshMetrics}
      >
        {({ isPending }) => (
          <>
            <RefreshCw
              aria-hidden="true"
              className={cn('size-3.5', isPending && 'animate-spin')}
              strokeWidth={1.75}
            />
            <span>刷新水位</span>
          </>
        )}
      </Button>
    </div>
  </div>
);

interface LoadedWorkspaceProps {
  liveState: AdminRateLimitConfigState;
  search: RateLimitSearch;
  overviewMetricsQuery: UseQueryResult<AdminRateLimitMetricsOutput>;
  versionsQuery: UseQueryResult<AdminRateLimitVersionsOutput>;
  isRefreshing: boolean;
  onRefreshMetrics: () => void;
  onSearchChange: (next: RateLimitSearchInput) => void;
}

const RateLimitLoadedWorkspace = ({
  liveState,
  search,
  overviewMetricsQuery,
  versionsQuery,
  isRefreshing,
  onRefreshMetrics,
  onSearchChange,
}: LoadedWorkspaceProps) => {
  const queryClient = useQueryClient();
  const [baselineConfig, setBaselineConfig] = useState<PublicRateLimitConfig>(liveState.config);
  const syncedBaselineRef = useRef<PublicRateLimitConfig>(baselineConfig);
  const [isSaving, setIsSaving] = useState(false);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [rollingBackVersion, setRollingBackVersion] = useState<number | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const invalidateRateLimitQueries = (): void => {
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.rateLimits.getConfig.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.rateLimits.listVersions.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.rateLimits.getMetrics.key(),
    });
  };

  const form = useRateLimitForm({
    defaultValues: configToRateLimitFormValues(baselineConfig),
    onSubmit: (values) => {
      if (isSaving || areRateLimitConfigsEqual(baselineConfig, toRateLimitConfig(values))) {
        return;
      }
      setSubmitError(null);
      setPublishDialogOpen(true);
    },
  });

  const formValues = useSelector(form.store, (state) => state.values);
  const canSubmit = useSelector(form.store, (state) => state.canSubmit);
  const draftConfig = toRateLimitConfig(formValues);
  const configChanges = diffRateLimitConfigs(baselineConfig, draftConfig);
  const isDirty = configChanges.length > 0;

  const handleConfirmPublish = async (note: string): Promise<void> => {
    if (isSaving) {
      return;
    }
    setSubmitError(null);
    setIsSaving(true);

    const { data: updated, error } = await safe(
      orpcClient.admin.rateLimits.updateConfig({
        body: toRateLimitUpdateBody({
          ...formValues,
          note,
        }),
      }),
    );
    setIsSaving(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        setPublishDialogOpen(false);
        return;
      }
      setSubmitError(resolveOrpcErrorMessage(error, '保存访问防护配置失败，请稍后重试'));
      return;
    }

    syncedBaselineRef.current = updated.config;
    setBaselineConfig(updated.config);
    form.reset(configToRateLimitFormValues(updated.config));
    setPublishDialogOpen(false);
    invalidateRateLimitQueries();
    toast.success(`已发布访问防护配置 v${updated.activeVersion ?? 1}`);
  };

  if (
    !isDirty &&
    !isSaving &&
    rollingBackVersion === null &&
    !areRateLimitConfigsEqual(baselineConfig, liveState.config)
  ) {
    setBaselineConfig(liveState.config);
  }

  useEffect(() => {
    if (!areRateLimitConfigsEqual(syncedBaselineRef.current, baselineConfig)) {
      syncedBaselineRef.current = baselineConfig;
      form.reset(configToRateLimitFormValues(baselineConfig));
    }
  }, [baselineConfig, form]);

  const { allowNextNavigation } = useDirtyLeaveBlocker({
    isDirty,
    disabled: isSaving || rollingBackVersion !== null,
  });

  const handleTabChange = (nextTab: RateLimitTab): void => {
    allowNextNavigation();
    onSearchChange({
      ...search,
      tab: nextTab,
    });
  };

  const handlePageChange = (nextPage: number): void => {
    allowNextNavigation();
    onSearchChange({
      ...search,
      page: nextPage,
    });
  };

  const handleResetDraft = (): void => {
    setSubmitError(null);
    form.reset(configToRateLimitFormValues(baselineConfig));
  };

  const handleRollback = async (version: number): Promise<void> => {
    const confirmed = await confirm({
      title: `回滚至访问防护配置 v${version}？`,
      description: '回滚将生成一条新版本快照并立即同步刷新线上限流缓存。',
      confirmLabel: '确认回滚',
      tone: 'warning',
    });
    if (!confirmed) {
      return;
    }

    setRollingBackVersion(version);
    const { data: updated, error } = await safe(
      orpcClient.admin.rateLimits.rollbackVersion({
        params: { version },
      }),
    );
    setRollingBackVersion(null);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(resolveOrpcErrorMessage(error, '回滚配置版本失败，请稍后重试'));
      return;
    }

    setSubmitError(null);
    syncedBaselineRef.current = updated.config;
    setBaselineConfig(updated.config);
    form.reset(configToRateLimitFormValues(updated.config));
    invalidateRateLimitQueries();
    toast.success(`已回滚并发布为 v${updated.activeVersion ?? 1}`);
  };

  const isVersionsTab = search.tab === 'versions';
  const isConfigTab = search.tab === 'config';

  const configFooter = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted tabular-nums">
        {isDirty ? (
          <>
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />
            <span>
              已修改 <span className="font-medium text-foreground">{configChanges.length}</span>{' '}
              项参数，尚未发布
            </span>
          </>
        ) : (
          <>
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />
            <span>
              {liveState.activeVersion !== null
                ? `当前参数与线上 v${liveState.activeVersion} 一致`
                : '当前参数与内置默认策略一致'}
            </span>
          </>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        <Button
          isDisabled={!isDirty || isSaving}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={handleResetDraft}
        >
          <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          还原草稿
        </Button>

        <Button
          form={RATE_LIMIT_CONFIG_FORM_ID}
          isDisabled={!isDirty || !canSubmit || isSaving}
          size="sm"
          type="submit"
          variant="primary"
        >
          <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          <span>预览并发布</span>
        </Button>
      </div>
    </div>
  );

  return (
    <WorkspaceShell
      contained={isVersionsTab}
      footer={isConfigTab ? configFooter : undefined}
      maxWidth="wide"
      toolbar={
        <RateLimitToolbar
          isDirty={isDirty}
          isRefreshing={isRefreshing}
          liveState={liveState}
          tab={search.tab}
          onOpenGuide={() => setGuideOpen(true)}
          onRefreshMetrics={onRefreshMetrics}
          onTabChange={handleTabChange}
        />
      }
    >
      {search.tab === 'config' ? (
        <RateLimitConfigTab
          form={form}
          isSubmitting={isSaving}
          liveState={liveState}
          metricsData={overviewMetricsQuery.data}
          metricsLoading={overviewMetricsQuery.isPending || overviewMetricsQuery.isFetching}
        />
      ) : search.tab === 'metrics' ? (
        <RateLimitMetricsTab
          range={search.metricsRange}
          onRangeChange={(nextRange) => {
            allowNextNavigation();
            onSearchChange({
              ...search,
              metricsRange: nextRange,
            });
          }}
        />
      ) : (
        <RateLimitVersionsTab
          data={versionsQuery.data}
          error={versionsQuery.error}
          loading={versionsQuery.isPending || versionsQuery.isFetching}
          page={search.page}
          rollingBackVersion={rollingBackVersion}
          onPageChange={handlePageChange}
          onRetry={() => void versionsQuery.refetch()}
          onRollback={(version) => void handleRollback(version)}
        />
      )}

      <RateLimitGuideDrawer
        config={draftConfig}
        isDraftDirty={isDirty}
        isOpen={guideOpen}
        onOpenChange={setGuideOpen}
      />

      <RateLimitPublishDialog
        activeVersion={liveState.activeVersion}
        changes={configChanges}
        isOpen={publishDialogOpen}
        isSubmitting={isSaving}
        submitError={submitError}
        onClearSubmitError={() => {
          if (submitError !== null) {
            setSubmitError(null);
          }
        }}
        onConfirm={handleConfirmPublish}
        onOpenChange={setPublishDialogOpen}
      />
    </WorkspaceShell>
  );
};

export const RateLimitPage = () => {
  const search = useSearch({ from: '/_authenticated/rate-limits' });
  const navigate = useNavigate({ from: '/rate-limits' });
  const queryClient = useQueryClient();

  const onSearchChange = (next: RateLimitSearchInput): void => {
    void navigate({ search: next });
  };

  const configQuery = useQuery(buildRateLimitConfigQueryOptions());
  const overviewMetricsQuery = useQuery({
    ...buildRateLimitMetricsQueryOptions('24h'),
    placeholderData: keepPreviousData,
  });
  const versionsQuery = useQuery({
    ...buildRateLimitVersionsQueryOptions(search.page),
    placeholderData: keepPreviousData,
  });

  const handleRefreshMetrics = (): void => {
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.rateLimits.getMetrics.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.rateLimits.getConfig.key(),
    });
  };

  if (configQuery.data !== undefined) {
    return (
      <RateLimitLoadedWorkspace
        isRefreshing={overviewMetricsQuery.isFetching || configQuery.isFetching}
        liveState={configQuery.data}
        overviewMetricsQuery={overviewMetricsQuery}
        search={search}
        versionsQuery={versionsQuery}
        onRefreshMetrics={handleRefreshMetrics}
        onSearchChange={onSearchChange}
      />
    );
  }

  const hasConfigError = !configQuery.isFetching && configQuery.isError;
  const isVersionsTab = search.tab === 'versions';

  return (
    <WorkspaceShell
      contained={isVersionsTab && !hasConfigError}
      maxWidth="wide"
      toolbar={
        <RateLimitToolbar
          isDirty={false}
          isRefreshing={configQuery.isFetching}
          liveState={undefined}
          tab={search.tab}
          onRefreshMetrics={handleRefreshMetrics}
          onTabChange={(nextTab) =>
            onSearchChange({
              ...search,
              tab: nextTab,
            })
          }
        />
      }
    >
      {hasConfigError ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState error={configQuery.error} onRetry={() => void configQuery.refetch()} />
        </Card>
      ) : isVersionsTab ? (
        <RateLimitVersionsTab
          data={versionsQuery.data}
          error={versionsQuery.error}
          loading={versionsQuery.isPending || versionsQuery.isFetching}
          page={search.page}
          rollingBackVersion={null}
          onPageChange={(nextPage) =>
            onSearchChange({
              ...search,
              page: nextPage,
            })
          }
          onRetry={() => void versionsQuery.refetch()}
          onRollback={() => {}}
        />
      ) : (
        <RateLimitConfigTabSkeleton />
      )}
    </WorkspaceShell>
  );
};
