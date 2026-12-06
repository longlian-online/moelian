import { Card, Skeleton } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Clock, Mail, UserRound } from 'lucide-react';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { FeedbackDetailDialog } from '@/features/feedback/FeedbackDetailDialog';
import { DEFAULT_FEEDBACK_SEARCH } from '@/features/feedback/search';
import type { AdminFeedbackListItem } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

export interface RecentFeedbackCardProps {
  readonly items: ReadonlyArray<AdminFeedbackListItem>;
  readonly loading: boolean;
  readonly error?: unknown;
  readonly onRetry?: () => void;
}

const FEEDBACK_SKELETON_KEYS = ['s1', 's2', 's3', 's4', 's5'] as const;

export const RecentFeedbackCard = ({ items, loading, error, onRetry }: RecentFeedbackCardProps) => {
  const [activeFeedbackId, setActiveFeedbackId] = useState<number | null>(null);
  const hasErrorWithoutData =
    !loading && error !== undefined && error !== null && items.length === 0;
  const activeIndex =
    activeFeedbackId !== null ? items.findIndex((entry) => entry.id === activeFeedbackId) : -1;
  const activeFeedback = activeIndex >= 0 ? (items[activeIndex] ?? null) : null;

  return (
    <Card className="border border-border/80 bg-surface">
      <Card.Header className="flex flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<Mail strokeWidth={1.75} />} size="sm" tone="accent" />
          <Card.Title>最新读者来信</Card.Title>
        </div>
        <Link
          className="
            inline-flex items-center gap-1 text-xs font-medium text-accent transition-opacity
            hover:opacity-80
          "
          search={DEFAULT_FEEDBACK_SEARCH}
          to="/feedback"
        >
          <span>全部来信</span>
          <ArrowRight aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        </Link>
      </Card.Header>

      <Card.Content className="flex flex-col gap-2.5">
        {hasErrorWithoutData ? (
          <ErrorState compact error={error} onRetry={onRetry} />
        ) : loading && items.length === 0 ? (
          <div className="flex flex-col gap-2.5" data-testid="recent-feedback-loading">
            {FEEDBACK_SKELETON_KEYS.map((key) => (
              <div
                key={key}
                className="
                  flex flex-col gap-1.5 rounded-xl border border-border/70 bg-background/70 p-3
                "
              >
                <Skeleton className="h-5 w-full rounded-md" />
                <Skeleton className="h-5 w-4/5 rounded-md" />
                <div className="mt-0.5 flex items-center justify-between gap-2">
                  <Skeleton className="h-4 w-24 rounded-md" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState compact title="暂时还没有读者来信" />
        ) : (
          items.map((item) => {
            const hasContact = item.contact !== null && item.contact.trim().length > 0;
            return (
              <button
                key={item.id}
                aria-label={`查看第 ${item.id} 条读者来信详情`}
                className="
                  block w-full cursor-pointer rounded-xl border border-border/70 bg-background/70
                  p-3 text-left transition-[border-color,background-color] duration-state
                  hover:border-accent/35 hover:bg-surface
                  focus-visible:outline-2 focus-visible:outline-offset-2
                  focus-visible:outline-accent
                "
                type="button"
                onClick={() => setActiveFeedbackId(item.id)}
              >
                <span
                  className="
                    line-clamp-2 text-sm/relaxed wrap-break-word whitespace-pre-line text-foreground
                  "
                >
                  {item.content}
                </span>
                <span className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock aria-hidden="true" className="size-3 opacity-75" strokeWidth={1.75} />
                    <time dateTime={item.createdAt}>
                      {formatSiteDateTime(item.createdAt, 'minute')}
                    </time>
                  </span>
                  {hasContact ? (
                    <StatusBadge tone="accent">留有联系方式</StatusBadge>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <UserRound
                        aria-hidden="true"
                        className="size-3 opacity-75"
                        strokeWidth={1.75}
                      />
                      <span>匿名</span>
                    </span>
                  )}
                </span>
              </button>
            );
          })
        )}
      </Card.Content>

      <FeedbackDetailDialog
        canNext={activeIndex >= 0 && activeIndex < items.length - 1}
        canPrev={activeIndex > 0}
        item={activeFeedback}
        positionLabel={
          activeIndex >= 0 ? `最新第 ${activeIndex + 1} / ${items.length} 封` : undefined
        }
        onClose={() => setActiveFeedbackId(null)}
        onNext={() => {
          const next = items[activeIndex + 1];
          if (next !== undefined) {
            setActiveFeedbackId(next.id);
          }
        }}
        onPrev={() => {
          const prev = items[activeIndex - 1];
          if (prev !== undefined) {
            setActiveFeedbackId(prev.id);
          }
        }}
      />
    </Card>
  );
};
