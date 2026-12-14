import { Button, Card, Separator, Skeleton } from '@heroui/react';
import { History, RotateCcw } from 'lucide-react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { PaginationBar } from '@/components/PaginationBar';
import { StatusBadge } from '@/components/StatusBadge';
import type { AdminRecommendationVersionsOutput } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

import { RECOMMENDATION_VERSIONS_PAGE_SIZE } from './search';

export interface RecommendationVersionsTabProps {
  data: AdminRecommendationVersionsOutput | undefined;
  isLoading: boolean;
  error: unknown;
  page: number;
  rollingBackVersion: number | null;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  onRollback: (version: number) => void;
}

export const RecommendationVersionsTab = ({
  data,
  isLoading,
  error,
  page,
  rollingBackVersion,
  onRetry,
  onPageChange,
  onRollback,
}: RecommendationVersionsTabProps) => {
  if (error) {
    return <ErrorState error={error} onRetry={onRetry} />;
  }

  if (isLoading || !data) {
    return (
      <Card className="p-5">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      </Card>
    );
  }

  if (data.items.length === 0) {
    return (
      <Card className="p-8">
        <EmptyState
          description="首次保存发布配置后，将在此自动记录历史版本快照并支持一键回滚。"
          icon={<History className="size-8 text-muted" strokeWidth={1.5} />}
          title="暂无发布记录"
        />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="gap-0 overflow-hidden p-0">
        <div className="divide-y divide-separator/80">
          {data.items.map((item) => (
            <div
              key={item.version}
              className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    v{item.version}
                  </span>
                  {item.isActive ? (
                    <StatusBadge tone="success" dot>
                      当前生效
                    </StatusBadge>
                  ) : null}
                  <span className="text-xs text-muted tabular-nums">
                    {formatSiteDateTime(item.createdAt)}
                    {item.operatorNickname ? ` · ${item.operatorNickname}` : ''}
                  </span>
                </div>

                <p className="text-xs text-muted tabular-nums">
                  配比：最新 {item.config.weights.latest}% / 热度 {item.config.weights.hot}% · 窗口{' '}
                  {item.config.hot.windowDays} 天 · 半衰期 {item.config.hot.halfLifeDays} 天 ·
                  短期去重 {item.config.recall.shortTermDedupTtlSec}s
                </p>

                {item.note ? (
                  <p className="truncate text-xs text-foreground/80">备注：{item.note}</p>
                ) : null}
              </div>

              <Button
                isDisabled={item.isActive || rollingBackVersion !== null}
                isPending={rollingBackVersion === item.version}
                size="sm"
                variant="secondary"
                onPress={() => onRollback(item.version)}
              >
                <RotateCcw className="size-3.5" strokeWidth={1.75} />
                回滚至此版
              </Button>
            </div>
          ))}
        </div>

        {data.total > RECOMMENDATION_VERSIONS_PAGE_SIZE ? (
          <>
            <Separator />
            <div className="px-5 py-3">
              <PaginationBar
                page={page}
                pageSize={RECOMMENDATION_VERSIONS_PAGE_SIZE}
                total={data.total}
                onPageChange={onPageChange}
              />
            </div>
          </>
        ) : null}
      </Card>
    </div>
  );
};
