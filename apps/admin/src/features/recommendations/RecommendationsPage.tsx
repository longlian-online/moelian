import { Button, Card, FieldError, Input, Spinner, Tabs, TextField, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useSelector } from '@tanstack/react-form';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { BookOpen, RefreshCw, RotateCcw, Save, Sparkles } from 'lucide-react';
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
  AdminRecommendationConfigState,
  AdminRecommendationVersionsOutput,
} from '@moelian/contracts/admin';
import { RECOMMENDATION_HEAT_REFRESH_JOB } from '@moelian/contracts/common';
import type { RecommendationConfig } from '@moelian/contracts/common';

import {
  areRecommendationConfigsEqual,
  configToRecommendationFormValues,
  RECOMMENDATION_CONFIG_FORM_ID,
  RECOMMENDATION_NOTE_MAX_LENGTH,
  resolveFirstFieldError,
  toRecommendationConfig,
  toRecommendationUpdateBody,
} from './recommendation-form';
import { RecommendationAlgorithmGuide } from './RecommendationAlgorithmGuide';
import {
  RecommendationConfigTab,
  RecommendationConfigTabSkeleton,
} from './RecommendationConfigTab';
import { RecommendationMetricsTab } from './RecommendationMetricsTab';
import { RecommendationPreviewTab } from './RecommendationPreviewTab';
import { RecommendationVersionsTab } from './RecommendationVersionsTab';
import {
  buildRecommendationConfigQueryOptions,
  buildRecommendationVersionsQueryOptions,
  isRecommendationTab,
} from './search';
import type { RecommendationSearch, RecommendationSearchInput, RecommendationTab } from './search';
import { useRecommendationForm } from './useRecommendationForm';

interface RecommendationsToolbarProps {
  tab: RecommendationTab;
  liveState: AdminRecommendationConfigState | undefined;
  isDirty: boolean;
  isRefreshingHeat: boolean;
  onTabChange: (nextTab: RecommendationTab) => void;
  onTriggerHeatRefresh: () => void;
  onOpenGuide?: () => void;
}

const RecommendationsToolbar = ({
  tab,
  liveState,
  isDirty,
  isRefreshingHeat,
  onTabChange,
  onTriggerHeatRefresh,
  onOpenGuide,
}: RecommendationsToolbarProps) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <Tabs
      className="w-fit"
      selectedKey={tab}
      onSelectionChange={(nextKey) => {
        if (isRecommendationTab(nextKey) && nextKey !== tab) {
          onTabChange(nextKey);
        }
      }}
    >
      <Tabs.ListContainer>
        <Tabs.List aria-label="推荐配置视图" className="w-fit">
          <Tabs.Tab className="px-3.5 whitespace-nowrap" id="config">
            参数配置
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className="px-3.5 whitespace-nowrap" id="preview">
            草稿对比预览
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className="px-3.5 whitespace-nowrap" id="versions">
            版本历史与回滚
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className="px-3.5 whitespace-nowrap" id="metrics">
            效果复盘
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
        <span>算法说明</span>
      </Button>

      <Button
        isDisabled={liveState === undefined}
        isPending={isRefreshingHeat}
        size="sm"
        type="button"
        variant="secondary"
        onPress={onTriggerHeatRefresh}
      >
        {({ isPending }) => (
          <>
            <RefreshCw
              aria-hidden="true"
              className={cn('size-3.5', isPending && 'animate-spin')}
              strokeWidth={1.75}
            />
            <span>手动重算热度榜</span>
          </>
        )}
      </Button>
    </div>
  </div>
);

interface LoadedWorkspaceProps {
  liveState: AdminRecommendationConfigState;
  search: RecommendationSearch;
  versionsQuery: UseQueryResult<AdminRecommendationVersionsOutput>;
  isRefreshingHeat: boolean;
  onTriggerHeatRefresh: () => void;
  onSearchChange: (next: RecommendationSearchInput) => void;
}

const RecommendationsLoadedWorkspace = ({
  liveState,
  search,
  versionsQuery,
  isRefreshingHeat,
  onTriggerHeatRefresh,
  onSearchChange,
}: LoadedWorkspaceProps) => {
  const queryClient = useQueryClient();
  const [baselineConfig, setBaselineConfig] = useState<RecommendationConfig>(liveState.config);
  const syncedBaselineRef = useRef<RecommendationConfig>(baselineConfig);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [rollingBackVersion, setRollingBackVersion] = useState<number | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const invalidateRecommendationQueries = (): void => {
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.recommendations.getConfig.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.recommendations.listVersions.key(),
    });
  };

  const form = useRecommendationForm({
    defaultValues: configToRecommendationFormValues(baselineConfig),
    onSubmit: async (values) => {
      if (isSaving) {
        return;
      }
      setSubmitError(null);
      setIsSaving(true);

      const { data: updated, error } = await safe(
        orpcClient.admin.recommendations.updateConfig({
          body: toRecommendationUpdateBody(values),
        }),
      );
      setIsSaving(false);

      if (error !== null) {
        if (isSessionInvalidatedError(error)) {
          return;
        }
        setSubmitError(resolveOrpcErrorMessage(error, '保存推荐配置失败，请稍后重试'));
        return;
      }

      syncedBaselineRef.current = updated.config;
      setBaselineConfig(updated.config);
      form.reset(configToRecommendationFormValues(updated.config));
      invalidateRecommendationQueries();
      toast.success(`已发布推荐配置 v${updated.activeVersion ?? 1}`);
    },
  });

  const formValues = useSelector(form.store, (state) => state.values);
  const canSubmit = useSelector(form.store, (state) => state.canSubmit);
  const draftConfig = toRecommendationConfig(formValues);
  const isConfigDirty = !areRecommendationConfigsEqual(draftConfig, baselineConfig);
  const isDirty = isConfigDirty || formValues.note.trim().length > 0;

  if (
    !isDirty &&
    !isSaving &&
    rollingBackVersion === null &&
    !areRecommendationConfigsEqual(baselineConfig, liveState.config)
  ) {
    setBaselineConfig(liveState.config);
  }

  useEffect(() => {
    if (!areRecommendationConfigsEqual(syncedBaselineRef.current, baselineConfig)) {
      syncedBaselineRef.current = baselineConfig;
      form.reset(configToRecommendationFormValues(baselineConfig));
    }
  }, [baselineConfig, form]);

  const { allowNextNavigation } = useDirtyLeaveBlocker({
    isDirty,
    disabled: isSaving || rollingBackVersion !== null,
  });

  const handleTabChange = (nextTab: RecommendationTab): void => {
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
    form.reset(configToRecommendationFormValues(baselineConfig));
  };

  const handleRollback = async (version: number): Promise<void> => {
    const confirmed = await confirm({
      title: `回滚至配置版本 v${version}？`,
      description: '回滚将生成一条新版本快照并立即同步刷新线上推荐配置缓存。',
      confirmLabel: '确认回滚',
      tone: 'warning',
    });
    if (!confirmed) {
      return;
    }

    setRollingBackVersion(version);
    const { data: updated, error } = await safe(
      orpcClient.admin.recommendations.rollbackVersion({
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
    form.reset(configToRecommendationFormValues(updated.config));
    invalidateRecommendationQueries();
    toast.success(`已回滚并发布为 v${updated.activeVersion ?? 1}`);
  };

  const isVersionsTab = search.tab === 'versions';
  const isConfigTab = search.tab === 'config';

  const configFooter = (
    <div
      className="
        flex flex-col gap-2.5
        sm:flex-row sm:items-start sm:justify-between
      "
    >
      <form.Field name="note">
        {(field) => {
          const noteError = resolveFirstFieldError(field.state.meta.errors);
          return (
            <TextField
              aria-label="本次发布备注"
              className="
                min-w-0 flex-1
                sm:max-w-md
              "
              fullWidth
              isDisabled={isSaving}
              isInvalid={noteError !== null}
              name="recommendation-publish-note"
              value={field.state.value}
              variant="secondary"
              onChange={(value) => {
                field.handleChange(value);
                if (submitError !== null) {
                  setSubmitError(null);
                }
              }}
            >
              <Input
                className="h-8 py-1 text-xs"
                maxLength={RECOMMENDATION_NOTE_MAX_LENGTH}
                placeholder="本次发布备注（选填，例如：调高最新路占比至 65% 以加强新作曝光）…"
                variant="secondary"
              />
              {noteError !== null ? <FieldError>{noteError}</FieldError> : null}
            </TextField>
          );
        }}
      </form.Field>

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
          isDisabled={isSaving}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => handleTabChange('preview')}
        >
          <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          对比预览
        </Button>

        <Button
          form={RECOMMENDATION_CONFIG_FORM_ID}
          isDisabled={!canSubmit || isSaving}
          isPending={isSaving}
          size="sm"
          type="submit"
          variant="primary"
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>发布中…</span>
              </>
            ) : (
              <>
                <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <span>保存并发布</span>
              </>
            )
          }
        </Button>
      </div>
    </div>
  );

  return (
    <WorkspaceShell
      contained={isVersionsTab}
      footer={isConfigTab ? configFooter : undefined}
      maxWidth="7xl"
      toolbar={
        <RecommendationsToolbar
          isDirty={isDirty}
          isRefreshingHeat={isRefreshingHeat}
          liveState={liveState}
          tab={search.tab}
          onOpenGuide={() => setGuideOpen(true)}
          onTabChange={handleTabChange}
          onTriggerHeatRefresh={onTriggerHeatRefresh}
        />
      }
    >
      {search.tab === 'config' ? (
        <RecommendationConfigTab
          form={form}
          isSubmitting={isSaving}
          liveState={liveState}
          submitError={submitError}
          onClearServerError={() => {
            if (submitError !== null) {
              setSubmitError(null);
            }
          }}
        />
      ) : search.tab === 'preview' ? (
        <RecommendationPreviewTab draftConfig={draftConfig} />
      ) : search.tab === 'metrics' ? (
        <RecommendationMetricsTab
          range={search.metricsRange}
          scope={search.metricsScope}
          onRangeChange={(nextRange) => {
            allowNextNavigation();
            onSearchChange({
              ...search,
              metricsRange: nextRange,
            });
          }}
          onScopeChange={(nextScope) => {
            allowNextNavigation();
            onSearchChange({
              ...search,
              metricsScope: nextScope,
            });
          }}
        />
      ) : (
        <RecommendationVersionsTab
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

      <RecommendationAlgorithmGuide
        config={draftConfig}
        isDraftDirty={isDirty}
        isOpen={guideOpen}
        onOpenChange={setGuideOpen}
      />
    </WorkspaceShell>
  );
};

export const RecommendationsPage = () => {
  const search = useSearch({ from: '/_authenticated/recommendations' });
  const navigate = useNavigate({ from: '/recommendations' });
  const queryClient = useQueryClient();

  const onSearchChange = (next: RecommendationSearchInput): void => {
    void navigate({ search: next });
  };

  const configQuery = useQuery(buildRecommendationConfigQueryOptions());
  const versionsQuery = useQuery({
    ...buildRecommendationVersionsQueryOptions(search.page),
    placeholderData: keepPreviousData,
  });

  const refreshHeatMutation = useMutation({
    ...orpc.admin.jobs.trigger.mutationOptions(),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: orpc.admin.recommendations.getConfig.key(),
      });
      if (result.status === 'completed') {
        toast.success(`热度榜重算完成（耗时 ${result.durationMs}ms）`);
      } else {
        toast.warning(`热度榜任务已跳过（${result.reason}）`);
      }
    },
    onError: (error) => {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(resolveOrpcErrorMessage(error, '热度榜重算触发失败，请稍后重试'));
    },
  });

  const handleTriggerHeatRefresh = (): void => {
    refreshHeatMutation.mutate({
      params: { name: RECOMMENDATION_HEAT_REFRESH_JOB },
      body: {},
    });
  };

  if (configQuery.data !== undefined) {
    return (
      <RecommendationsLoadedWorkspace
        isRefreshingHeat={refreshHeatMutation.isPending}
        liveState={configQuery.data}
        search={search}
        versionsQuery={versionsQuery}
        onSearchChange={onSearchChange}
        onTriggerHeatRefresh={handleTriggerHeatRefresh}
      />
    );
  }

  const hasConfigError = !configQuery.isFetching && configQuery.isError;
  const isVersionsTab = search.tab === 'versions';

  return (
    <WorkspaceShell
      contained={isVersionsTab && !hasConfigError}
      maxWidth="7xl"
      toolbar={
        <RecommendationsToolbar
          isDirty={false}
          isRefreshingHeat={refreshHeatMutation.isPending}
          liveState={undefined}
          tab={search.tab}
          onTabChange={(nextTab) =>
            onSearchChange({
              ...search,
              tab: nextTab,
            })
          }
          onTriggerHeatRefresh={handleTriggerHeatRefresh}
        />
      }
    >
      {hasConfigError ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState error={configQuery.error} onRetry={() => void configQuery.refetch()} />
        </Card>
      ) : isVersionsTab ? (
        <RecommendationVersionsTab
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
        <RecommendationConfigTabSkeleton />
      )}
    </WorkspaceShell>
  );
};
