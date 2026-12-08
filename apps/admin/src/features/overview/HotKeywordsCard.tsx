import { Card, Skeleton } from '@heroui/react';
import { Search } from 'lucide-react';

import { EmptyState } from '@/components/EmptyState';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { formatMetricCount } from '@/features/analytics/format';
import { cn } from '@/lib/tv';
import type { AnalyticsHotKeyword } from '@moelian/contracts/admin';

export interface HotKeywordsCardProps {
  readonly keywords: ReadonlyArray<AnalyticsHotKeyword>;
  readonly loading: boolean;
}

const MAX_KEYWORDS = 10;
const TOP_HIGHLIGHT_COUNT = 3;
const KEYWORD_SKELETON_KEYS = ['k1', 'k2', 'k3', 'k4', 'k5'] as const;

export const HotKeywordsCard = ({ keywords, loading }: HotKeywordsCardProps) => {
  const visibleKeywords = keywords.slice(0, MAX_KEYWORDS);
  const maxCount = Math.max(1, visibleKeywords[0]?.count ?? 1);

  return (
    <Card className="border border-border/80 bg-surface">
      <Card.Header className="flex flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<Search strokeWidth={1.75} />} size="sm" tone="accent" />
          <Card.Title>近期热搜词</Card.Title>
        </div>
        <StatusBadge tone="neutral">全站时间窗</StatusBadge>
      </Card.Header>

      <Card.Content>
        {loading && visibleKeywords.length === 0 ? (
          <div className="flex flex-col gap-2.5" data-testid="hot-keywords-loading">
            {KEYWORD_SKELETON_KEYS.map((key) => (
              <div key={key} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="size-5 rounded-md" />
                    <Skeleton className="h-4 w-24 rounded-md" />
                  </div>
                  <Skeleton className="h-3.5 w-8 rounded-md" />
                </div>
                <Skeleton className="h-1 w-full rounded-full" />
              </div>
            ))}
          </div>
        ) : visibleKeywords.length === 0 ? (
          <EmptyState compact title="所选时间窗内暂无热搜记录" />
        ) : (
          <ol className="flex flex-col gap-2.5">
            {visibleKeywords.map((item, index) => {
              const rank = index + 1;
              const isTopThree = index < TOP_HIGHLIGHT_COUNT;
              const ratioPercent = Math.min(100, Math.max(4, (item.count / maxCount) * 100));

              return (
                <li key={item.keyword} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          `
                            inline-flex size-5 shrink-0 items-center justify-center rounded-md
                            text-2xs font-semibold tabular-nums
                          `,
                          isTopThree
                            ? 'bg-accent-soft text-accent-soft-foreground'
                            : 'bg-surface-secondary text-muted',
                        )}
                      >
                        {rank}
                      </span>
                      <TruncatedText
                        className="text-sm text-foreground"
                        text={item.keyword}
                        wrapperClassName="min-w-0 flex-1"
                      />
                    </div>
                    <span className="shrink-0 text-xs font-medium text-muted tabular-nums">
                      {formatMetricCount(item.count)}
                    </span>
                  </div>

                  <div className="h-1 w-full overflow-hidden rounded-full bg-surface-tertiary/80">
                    <div
                      className={cn(
                        'h-full rounded-full',
                        isTopThree ? 'bg-accent/75' : 'bg-accent/40',
                      )}
                      style={{ width: `${ratioPercent}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </Card.Content>
    </Card>
  );
};
