import { Skeleton, Tabs, toast } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';

import { ErrorState } from '@/components/ErrorState';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { orpc } from '@/lib/orpc/client';
import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { confirm } from '@/stores/confirm.store';
import { RECOMMENDATION_HEAT_REFRESH_JOB } from '@moelian/contracts/common';
import type { RecommendationConfig } from '@moelian/contracts/common';

import { RecommendationConfigTab } from './RecommendationConfigTab';
import { RecommendationPreviewTab } from './RecommendationPreviewTab';
import { RecommendationVersionsTab } from './RecommendationVersionsTab';
import {
  buildRecommendationConfigQueryOptions,
  buildRecommendationVersionsQueryOptions,
} from './search';
import type { RecommendationTab } from './search';

const isConfigEqual = (a: RecommendationConfig, b: RecommendationConfig): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export const RecommendationsPage = () => {
  const search = useSearch({ from: '/_authenticated/recommendations' });
  const navigate = useNavigate({ from: '/recommendations' });
  const queryClient = useQueryClient();

  const configQuery = useQuery(buildRecommendationConfigQueryOptions());
  const versionsQuery = useQuery(buildRecommendationVersionsQueryOptions(search.page));

  const [draftOverride, setDraftOverride] = useState<RecommendationConfig | null>(null);
  const [note, setNote] = useState('');
  const [rollingBackVersion, setRollingBackVersion] = useState<number | null>(null);

  const liveConfig = configQuery.data?.config;
  const effectiveDraft = draftOverride ?? liveConfig ?? null;
  const isDirty = Boolean(draftOverride && liveConfig && !isConfigEqual(draftOverride, liveConfig));

  const invalidateRecommendationQueries = () => {
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.recommendations.getConfig.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.recommendations.listVersions.key(),
    });
  };

  const updateMutation = useMutation({
    ...orpc.admin.recommendations.updateConfig.mutationOptions(),
    onSuccess: (updated) => {
      setDraftOverride(null);
      setNote('');
      invalidateRecommendationQueries();
      toast.success(`已发布推荐配置 v${updated.activeVersion ?? 1}`);
    },
  });

  const rollbackMutation = useMutation({
    ...orpc.admin.recommendations.rollbackVersion.mutationOptions(),
    onSuccess: (updated) => {
      setDraftOverride(null);
      invalidateRecommendationQueries();
      toast.success(`已回滚并发布为 v${updated.activeVersion ?? 1}`);
    },
    onSettled: () => {
      setRollingBackVersion(null);
    },
  });

  const refreshHeatMutation = useMutation({
    ...orpc.admin.jobs.trigger.mutationOptions(),
    onSuccess: (result) => {
      invalidateRecommendationQueries();
      if (result.status === 'completed') {
        toast.success(`热度榜重算完成（耗时 ${result.durationMs}ms）`);
      } else {
        toast.warning(`热度榜任务已跳过（${result.reason}）`);
      }
    },
    onError: (error) => {
      toast.danger(resolveOrpcErrorMessage(error, '热度榜重算触发失败，请稍后重试'));
    },
  });

  const handleTabChange = (nextTab: RecommendationTab) => {
    void navigate({
      search: (prev) => ({ ...prev, tab: nextTab }),
    });
  };

  const handlePageChange = (nextPage: number) => {
    void navigate({
      search: (prev) => ({ ...prev, page: nextPage }),
    });
  };

  const handlePublish = () => {
    if (!effectiveDraft) return;
    updateMutation.mutate({
      body: {
        config: effectiveDraft,
        note: note.trim(),
      },
    });
  };

  const handleRollback = async (version: number) => {
    const confirmed = await confirm({
      title: `回滚至配置版本 v${version}？`,
      description: '回滚将生成一条新版本快照并立即同步刷新线上推荐配置缓存。',
      confirmLabel: '确认回滚',
    });
    if (!confirmed) return;

    setRollingBackVersion(version);
    rollbackMutation.mutate({ params: { version } });
  };

  const handleTriggerHeatRefresh = () => {
    refreshHeatMutation.mutate({
      params: { name: RECOMMENDATION_HEAT_REFRESH_JOB },
      body: {},
    });
  };

  return (
    <WorkspaceShell
      maxWidth="7xl"
      toolbar={
        <Tabs
          selectedKey={search.tab}
          onSelectionChange={(key) => {
            if (key === 'config' || key === 'preview' || key === 'versions') {
              handleTabChange(key);
            }
          }}
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="推荐配置视图">
              <Tabs.Tab id="config">
                参数配置
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="preview">
                草稿对比预览
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="versions">
                版本历史与回滚
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      }
    >
      {configQuery.error ? (
        <ErrorState error={configQuery.error} onRetry={() => void configQuery.refetch()} />
      ) : configQuery.isLoading || !configQuery.data || !effectiveDraft ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <div
            className="
              grid grid-cols-1 gap-5
              lg:grid-cols-2
            "
          >
            <Skeleton className="h-72 w-full rounded-2xl" />
            <Skeleton className="h-72 w-full rounded-2xl" />
          </div>
        </div>
      ) : search.tab === 'config' ? (
        <RecommendationConfigTab
          draftConfig={effectiveDraft}
          isDirty={isDirty}
          isRefreshingHeat={refreshHeatMutation.isPending}
          isSaving={updateMutation.isPending}
          liveState={configQuery.data}
          note={note}
          submitError={
            updateMutation.error
              ? resolveOrpcErrorMessage(updateMutation.error, '保存推荐配置失败，请稍后重试')
              : null
          }
          onDraftChange={setDraftOverride}
          onGoPreview={() => handleTabChange('preview')}
          onNoteChange={setNote}
          onPublish={handlePublish}
          onResetDraft={() => {
            setDraftOverride(null);
            setNote('');
          }}
          onTriggerHeatRefresh={handleTriggerHeatRefresh}
        />
      ) : search.tab === 'preview' ? (
        <RecommendationPreviewTab draftConfig={effectiveDraft} />
      ) : (
        <RecommendationVersionsTab
          data={versionsQuery.data}
          error={versionsQuery.error}
          isLoading={versionsQuery.isLoading}
          page={search.page}
          rollingBackVersion={rollingBackVersion}
          onPageChange={handlePageChange}
          onRetry={() => void versionsQuery.refetch()}
          onRollback={(version) => void handleRollback(version)}
        />
      )}
    </WorkspaceShell>
  );
};
