import { buttonVariants, Card, Skeleton } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { ChartColumn, FileText, Layers, Vote } from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { WorkAnalyticsTab } from '@/features/analytics/WorkAnalyticsTab';
import { WorkChaptersTab } from '@/features/chapters/WorkChaptersTab';
import { extractOrpcErrorCode, orpc } from '@/lib/orpc';
import { cn } from '@/lib/tv';
import { PositiveIntIdParamSchema, PublishStatus } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { useWorkUploadEntry } from './upload-entry';
import { toggleWorkPublishStatus } from './work-actions';
import {
  DEFAULT_WORK_STUDIO_SEARCH,
  DEFAULT_WORKS_SEARCH,
  WorkStudioSearchSchema,
} from './work-search-params';
import type { WorkStudioSearch, WorkStudioTab } from './work-search-params';
import { WorkClassificationTab } from './WorkClassificationTab';
import { WorkInfoTab } from './WorkInfoTab';
import { WorkStudioHeader } from './WorkStudioHeader';

const NOT_FOUND_CODE: AppErrorCode = 'NOT_FOUND';

const STUDIO_TABS: ReadonlyArray<{
  readonly key: WorkStudioTab;
  readonly label: string;
  readonly icon: typeof Layers;
}> = [
  { key: 'chapters', label: '章节', icon: Layers },
  { key: 'info', label: '资料与标签', icon: FileText },
  { key: 'classification', label: '读者分类', icon: Vote },
  { key: 'analytics', label: '阅读数据', icon: ChartColumn },
];

const buildTabNavigationSearch = (nextTab: WorkStudioTab): WorkStudioSearch =>
  WorkStudioSearchSchema.parse({ tab: nextTab });

export interface WorkStudioPageViewProps {
  readonly rawWorkId: string;
  readonly search: WorkStudioSearch;
  readonly onSearchChange: (nextSearch: WorkStudioSearch) => void;
  readonly onDeleted: () => void;
}

interface WorkStudioContentProps {
  readonly workId: number;
  readonly search: WorkStudioSearch;
  readonly onSearchChange: (nextSearch: WorkStudioSearch) => void;
  readonly onDeleted: () => void;
}

const WorkStudioContent = ({
  workId,
  search,
  onSearchChange,
  onDeleted,
}: WorkStudioContentProps) => {
  const { openUploadForWork, openReplaceForChapter } = useWorkUploadEntry();
  const [publishPulseKey, setPublishPulseKey] = useState(0);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);

  const workQuery = useQuery(
    orpc.admin.works.get.queryOptions({
      input: { params: { id: workId } },
    }),
  );

  if (workQuery.isPending) {
    return (
      <WorkspaceShell
        maxWidth="wide"
        toolbar={
          <div className="flex flex-col gap-3">
            <div
              className="
                flex flex-col gap-3.5
                lg:flex-row lg:items-center lg:justify-between
              "
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <Skeleton className="h-14 w-10 shrink-0 rounded-lg" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-5 w-40 rounded-md" />
                    <Skeleton className="h-5 w-14 rounded-full" />
                    <Skeleton className="h-5 w-12 rounded-full" />
                  </div>
                  <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Skeleton className="h-8 w-20 rounded-lg" />
                <Skeleton className="h-8 w-22 rounded-lg" />
                <Skeleton className="h-8 w-22 rounded-lg" />
              </div>
            </div>
            <div className="-mb-3 flex gap-4 border-t border-separator/70 pt-3 pb-2.5">
              <Skeleton className="h-4 w-16 rounded-md" />
              <Skeleton className="h-4 w-20 rounded-md" />
              <Skeleton className="h-4 w-18 rounded-md" />
              <Skeleton className="h-4 w-18 rounded-md" />
            </div>
          </div>
        }
        toolbarClassName="bg-surface pb-3"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-56 rounded-lg" />
              <Skeleton className="h-8 w-28 rounded-lg" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-22 rounded-lg" />
              <Skeleton className="h-8 w-22 rounded-lg" />
            </div>
          </div>
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      </WorkspaceShell>
    );
  }

  if (workQuery.isError) {
    const isNotFound = extractOrpcErrorCode(workQuery.error) === NOT_FOUND_CODE;
    return (
      <div
        className="
          mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6
          sm:px-6
          lg:px-8
        "
      >
        <Card className="border border-border/80 bg-surface">
          {isNotFound ? (
            <EmptyState
              action={
                <Link
                  className={buttonVariants({ size: 'sm', variant: 'secondary' })}
                  search={DEFAULT_WORKS_SEARCH}
                  to="/works"
                >
                  返回书库
                </Link>
              }
              description="该作品可能已被删除或不存在。"
              title="未找到该作品"
            />
          ) : (
            <ErrorState error={workQuery.error} onRetry={() => void workQuery.refetch()} />
          )}
        </Card>
      </div>
    );
  }

  const work = workQuery.data;

  const handleToggleStatus = async (): Promise<void> => {
    if (isTogglingStatus) {
      return;
    }
    const result = await toggleWorkPublishStatus(work, setIsTogglingStatus);
    if (result.outcome === 'updated' && result.nextStatus === PublishStatus.Published) {
      setPublishPulseKey((count) => count + 1);
    }
  };

  const handleRequestUpload = (): void => {
    openUploadForWork(work);
  };

  const getTabBadge = (tabKey: WorkStudioTab): number | null => {
    if (tabKey === 'chapters') {
      return work.totalChapterCount;
    }
    if (tabKey === 'classification' && work.classificationCount > 0) {
      return work.classificationCount;
    }
    return null;
  };

  const isContainedTab = search.tab === 'chapters';

  return (
    <WorkspaceShell
      contained={isContainedTab}
      maxWidth="wide"
      toolbar={
        <div className="flex flex-col gap-3">
          <WorkStudioHeader
            isTogglingStatus={isTogglingStatus}
            publishPulseKey={publishPulseKey}
            work={work}
            onRequestUpload={handleRequestUpload}
            onToggleStatus={() => void handleToggleStatus()}
          />

          <LayoutGroup id="work-studio-tabs">
            <div
              aria-label="单作工作区标签"
              className="-mb-3 flex gap-1 overflow-x-auto border-t border-separator/70 pt-1"
              role="tablist"
            >
              {STUDIO_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = search.tab === tab.key;
                const badge = getTabBadge(tab.key);
                return (
                  <button
                    key={tab.key}
                    aria-selected={active}
                    className={cn(
                      `
                        relative inline-flex shrink-0 items-center gap-1.5 rounded-t-lg px-3.5
                        py-2.5 text-sm font-medium whitespace-nowrap transition-colors
                        focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                        focus-visible:ring-inset
                      `,
                      active
                        ? 'text-accent'
                        : `
                          text-muted
                          hover:text-foreground
                        `,
                    )}
                    role="tab"
                    type="button"
                    onClick={() => {
                      if (tab.key !== search.tab) {
                        onSearchChange(buildTabNavigationSearch(tab.key));
                      }
                    }}
                  >
                    <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
                    <span>{tab.label}</span>
                    {badge !== null ? (
                      <span
                        className="
                          rounded-full bg-surface-secondary px-1.5 py-0.5 text-2xs font-medium
                          text-muted tabular-nums
                        "
                      >
                        {badge}
                      </span>
                    ) : null}
                    {active ? (
                      <MotionIndicator
                        className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-accent"
                        layoutId="work-studio-tab-indicator"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </div>
      }
      toolbarClassName="bg-surface pb-3"
    >
      {search.tab === 'chapters' ? (
        <WorkChaptersTab
          key={work.id}
          search={search}
          work={work}
          onReplaceChapter={(chapter) => openReplaceForChapter(work, chapter)}
          onRequestUpload={handleRequestUpload}
          onSearchChange={onSearchChange}
          onWorkPublished={() => setPublishPulseKey((count) => count + 1)}
        />
      ) : null}

      {search.tab === 'info' ? (
        <div
          className="
            rounded-2xl border border-border/80 bg-surface p-5
            sm:p-6
          "
        >
          <WorkInfoTab
            work={work}
            onDeleted={onDeleted}
            onNavigateChapters={() => onSearchChange(DEFAULT_WORK_STUDIO_SEARCH)}
          />
        </div>
      ) : null}

      {search.tab === 'classification' ? <WorkClassificationTab workId={work.id} /> : null}

      {search.tab === 'analytics' ? (
        <WorkAnalyticsTab
          contentType={work.contentType}
          search={search}
          workId={work.id}
          onSearchChange={(patch) => onSearchChange({ ...search, ...patch })}
        />
      ) : null}
    </WorkspaceShell>
  );
};

export const WorkStudioPageView = ({
  rawWorkId,
  search,
  onSearchChange,
  onDeleted,
}: WorkStudioPageViewProps) => {
  const parsedWorkIdResult = PositiveIntIdParamSchema.safeParse(rawWorkId);
  if (!parsedWorkIdResult.success) {
    return (
      <div
        className="
          mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6
          sm:px-6
          lg:px-8
        "
      >
        <Card className="border border-border/80 bg-surface">
          <EmptyState
            action={
              <Link
                className={buttonVariants({ size: 'sm', variant: 'secondary' })}
                search={DEFAULT_WORKS_SEARCH}
                to="/works"
              >
                返回书库
              </Link>
            }
            description="请检查链接中的作品编号是否为有效正整数。"
            title="作品编号无效"
          />
        </Card>
      </div>
    );
  }

  return (
    <WorkStudioContent
      search={search}
      workId={parsedWorkIdResult.data}
      onDeleted={onDeleted}
      onSearchChange={onSearchChange}
    />
  );
};

export const WorkStudioPage = () => {
  const { workId } = useParams({ from: '/_authenticated/works/$workId' });
  const search = useSearch({ from: '/_authenticated/works/$workId' });
  const navigate = useNavigate({ from: '/works/$workId' });

  return (
    <WorkStudioPageView
      rawWorkId={workId}
      search={search}
      onDeleted={() =>
        void navigate({
          to: '/works',
          search: DEFAULT_WORKS_SEARCH,
          replace: true,
        })
      }
      onSearchChange={(nextSearch) => {
        void navigate({ search: nextSearch });
      }}
    />
  );
};
