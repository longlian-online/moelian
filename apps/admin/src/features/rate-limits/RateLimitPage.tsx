import { Button, Card, Tabs, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { BookOpen, RefreshCw, RotateCcw, Save } from 'lucide-react';
import { useState } from 'react';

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
  AdminRateLimitVersionsOutput,
} from '@moelian/contracts/admin';
import { GLOBAL_DEFAULT_RULE_KEY, resolveEffectiveRateLimitRule } from '@moelian/contracts/common';
import type {
  DynamicRateLimitConfig,
  RateLimitCatalogEntry,
  RateLimitRule,
} from '@moelian/contracts/common';

import {
  areDynamicConfigsEqual,
  diffDynamicRateLimitConfigs,
  normalizeRuleOverrideEntry,
  removeRuleOverrideEntry,
  toRateLimitUpdateBody,
} from './rate-limit-form';
import { RateLimitCatalogTab, RateLimitCatalogTabSkeleton } from './RateLimitCatalogTab';
import { RateLimitGuideDrawer } from './RateLimitGuideDrawer';
import { RateLimitMetricsTab } from './RateLimitMetricsTab';
import { RateLimitPublishDialog } from './RateLimitPublishDialog';
import { RateLimitRuleDrawer } from './RateLimitRuleDrawer';
import { RateLimitVersionsTab } from './RateLimitVersionsTab';
import {
  buildRateLimitConfigQueryOptions,
  buildRateLimitVersionsQueryOptions,
  isRateLimitTab,
} from './search';
import type { RateLimitSearch, RateLimitSearchInput, RateLimitTab } from './search';

interface RateLimitToolbarProps {
  tab: RateLimitTab;
  liveState: AdminRateLimitConfigState | undefined;
  changeCount: number;
  isRefreshing: boolean;
  onTabChange: (nextTab: RateLimitTab) => void;
  onRefresh: () => void;
  onOpenGuide?: () => void;
}

const RateLimitToolbar = ({
  tab,
  liveState,
  changeCount,
  isRefreshing,
  onTabChange,
  onRefresh,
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
            规则目录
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
            : '契约默认'}
      </StatusBadge>

      {changeCount > 0 ? (
        <StatusBadge className="whitespace-nowrap tabular-nums" tone="warning">
          草稿未发布 · {changeCount} 项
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
        onPress={onRefresh}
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
  versionsQuery: UseQueryResult<AdminRateLimitVersionsOutput>;
  isRefreshing: boolean;
  onRefresh: () => void;
  onSearchChange: (next: RateLimitSearchInput) => void;
}

const RateLimitLoadedWorkspace = ({
  liveState,
  search,
  versionsQuery,
  isRefreshing,
  onRefresh,
  onSearchChange,
}: LoadedWorkspaceProps) => {
  const queryClient = useQueryClient();
  // null 表示未偏离 liveState.config，自动随后端刷新同步，避免 render/effect 状态回写。
  const [draftOverrides, setDraftOverrides] = useState<Record<string, RateLimitRule> | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [rollingBackVersion, setRollingBackVersion] = useState<number | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [ruleDrawerOpen, setRuleDrawerOpen] = useState(false);
  const [editingRuleKey, setEditingRuleKey] = useState<string | null>(null);

  const catalogByKey = new Map(liveState.catalog.map((entry) => [entry.ruleKey, entry]));
  const draftConfig: DynamicRateLimitConfig =
    draftOverrides !== null ? { schemaVersion: 1, overrides: draftOverrides } : liveState.config;

  const configChanges = diffDynamicRateLimitConfigs(liveState.config, draftConfig, catalogByKey);
  const isDirty = configChanges.length > 0;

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

  const commitDraftOverrides = (nextOverrides: Record<string, RateLimitRule>): void => {
    const nextConfig: DynamicRateLimitConfig = {
      schemaVersion: 1,
      overrides: nextOverrides,
    };
    setDraftOverrides(areDynamicConfigsEqual(liveState.config, nextConfig) ? null : nextOverrides);
  };

  const handleApplyRule = (entry: RateLimitCatalogEntry, nextRule: RateLimitRule): void => {
    const nextOverrides = normalizeRuleOverrideEntry(draftConfig.overrides, entry, nextRule);
    commitDraftOverrides(nextOverrides);
  };

  const handleToggleRuleEnabled = (entry: RateLimitCatalogEntry, enabled: boolean): void => {
    const { rule } = resolveEffectiveRateLimitRule(entry.ruleKey, draftConfig, catalogByKey);
    handleApplyRule(entry, {
      ...rule,
      enabled,
    });
  };

  const handleRestoreRuleDefault = (entry: RateLimitCatalogEntry): void => {
    const nextOverrides = removeRuleOverrideEntry(draftConfig.overrides, entry.ruleKey);
    commitDraftOverrides(nextOverrides);
  };

  const handleOpenRuleDrawer = (entry: RateLimitCatalogEntry): void => {
    setEditingRuleKey(entry.ruleKey);
    setRuleDrawerOpen(true);
  };

  const handleConfirmPublish = async (note: string): Promise<void> => {
    if (isSaving || !isDirty) {
      return;
    }
    setSubmitError(null);
    setIsSaving(true);

    const { data: updated, error } = await safe(
      orpcClient.admin.rateLimits.updateConfig({
        body: toRateLimitUpdateBody(draftConfig, liveState.activeVersion, note),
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

    setDraftOverrides(null);
    setPublishDialogOpen(false);
    invalidateRateLimitQueries();
    toast.success(`已发布访问防护配置 v${updated.activeVersion ?? 1}`);
  };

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
    setDraftOverrides(null);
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
    setDraftOverrides(null);
    invalidateRateLimitQueries();
    toast.success(`已回滚并发布为 v${updated.activeVersion ?? 1}`);
  };

  const editingEntry = editingRuleKey !== null ? (catalogByKey.get(editingRuleKey) ?? null) : null;
  const editingResolved =
    editingEntry !== null
      ? resolveEffectiveRateLimitRule(editingEntry.ruleKey, draftConfig, catalogByKey)
      : null;
  const fallbackGlobalRule = resolveEffectiveRateLimitRule(
    GLOBAL_DEFAULT_RULE_KEY,
    draftConfig,
    catalogByKey,
  ).rule;

  const isVersionsTab = search.tab === 'versions';
  const isConfigTab = search.tab === 'config';

  const configFooter = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted tabular-nums">
        {isDirty ? (
          <>
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />
            <span>
              草稿共变更 <span className="font-medium text-foreground">{configChanges.length}</span>{' '}
              项策略参数，尚未发布
            </span>
          </>
        ) : (
          <>
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />
            <span>
              {liveState.activeVersion !== null
                ? `当前策略表与线上 v${liveState.activeVersion} 一致`
                : '当前策略表全部使用契约默认规则'}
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
          isDisabled={!isDirty || isSaving}
          size="sm"
          type="button"
          variant="primary"
          onPress={() => {
            setSubmitError(null);
            setPublishDialogOpen(true);
          }}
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
          changeCount={configChanges.length}
          isRefreshing={isRefreshing}
          liveState={liveState}
          tab={search.tab}
          onOpenGuide={() => setGuideOpen(true)}
          onRefresh={onRefresh}
          onTabChange={handleTabChange}
        />
      }
    >
      {search.tab === 'config' ? (
        <RateLimitCatalogTab
          budgetOnly={search.budgetOnly}
          catalogByKey={catalogByKey}
          domainFilter={search.domain}
          draftConfig={draftConfig}
          isSubmitting={isSaving}
          liveState={liveState}
          overrideOnly={search.overrideOnly}
          searchQuery={search.q}
          onBudgetOnlyChange={(budgetOnly) => {
            allowNextNavigation();
            onSearchChange({ ...search, budgetOnly });
          }}
          onDomainFilterChange={(domain) => {
            allowNextNavigation();
            onSearchChange({ ...search, domain });
          }}
          onEditRule={handleOpenRuleDrawer}
          onInspectMetrics={(ruleKey) => {
            allowNextNavigation();
            onSearchChange({ ...search, tab: 'metrics', ruleKey });
          }}
          onOverrideOnlyChange={(overrideOnly) => {
            allowNextNavigation();
            onSearchChange({ ...search, overrideOnly });
          }}
          onRestoreRuleDefault={handleRestoreRuleDefault}
          onSearchQueryChange={(q) => {
            allowNextNavigation();
            onSearchChange({ ...search, q });
          }}
          onToggleRuleEnabled={handleToggleRuleEnabled}
        />
      ) : search.tab === 'metrics' ? (
        <RateLimitMetricsTab
          catalog={liveState.catalog}
          range={search.metricsRange}
          ruleKey={search.ruleKey}
          onRangeChange={(nextRange) => {
            allowNextNavigation();
            onSearchChange({
              ...search,
              metricsRange: nextRange,
            });
          }}
          onRuleKeyChange={(nextRuleKey) => {
            allowNextNavigation();
            onSearchChange({
              ...search,
              ruleKey: nextRuleKey,
            });
          }}
        />
      ) : (
        <RateLimitVersionsTab
          catalogByKey={catalogByKey}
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

      <RateLimitRuleDrawer
        effectiveRule={editingResolved?.rule ?? null}
        effectiveSource={editingResolved?.source ?? 'global_default'}
        entry={editingEntry}
        fallbackGlobalRule={fallbackGlobalRule}
        hasOverride={editingEntry !== null && editingEntry.ruleKey in draftConfig.overrides}
        isOpen={ruleDrawerOpen}
        isSubmitting={isSaving}
        onApplyRule={handleApplyRule}
        onOpenChange={setRuleDrawerOpen}
        onRestoreDefault={handleRestoreRuleDefault}
      />

      <RateLimitGuideDrawer
        catalog={liveState.catalog}
        catalogByKey={catalogByKey}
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
  const versionsQuery = useQuery({
    ...buildRateLimitVersionsQueryOptions(search.page),
    placeholderData: keepPreviousData,
  });

  const handleRefresh = (): void => {
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.rateLimits.getConfig.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.rateLimits.getMetrics.key(),
    });
  };

  if (configQuery.data !== undefined) {
    return (
      <RateLimitLoadedWorkspace
        isRefreshing={configQuery.isFetching}
        liveState={configQuery.data}
        search={search}
        versionsQuery={versionsQuery}
        onRefresh={handleRefresh}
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
          changeCount={0}
          isRefreshing={configQuery.isFetching}
          liveState={undefined}
          tab={search.tab}
          onRefresh={handleRefresh}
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
          catalogByKey={new Map()}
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
        <RateLimitCatalogTabSkeleton />
      )}
    </WorkspaceShell>
  );
};
