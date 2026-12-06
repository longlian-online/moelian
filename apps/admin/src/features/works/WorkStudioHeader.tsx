import { Button, buttonVariants, Card, Tooltip } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import {
  ArrowLeft,
  Clock,
  CloudUpload,
  ExternalLink,
  Eye,
  Layers,
  PenLine,
  Sparkles,
  Users,
} from 'lucide-react';

import { PublishPulse } from '@/components/PublishPulse';
import { StatusBadge } from '@/components/StatusBadge';
import { WorkCover } from '@/components/WorkCover';
import { resolveMainSiteUrl } from '@/lib/env';
import type { AdminWorkDetail } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

import {
  getWorkActionGuards,
  WORK_MAIN_SITE_DRAFT_TOOLTIP,
  WORK_PUBLISH_GUARD_TOOLTIP,
} from './work-actions';
import {
  buildMainSiteWorkUrl,
  CONTENT_TYPE_LABELS,
  formatWorkCount,
  LENGTH_TYPE_LABELS,
  PUBLISH_STATUS_META,
  SERIAL_STATUS_LABELS,
} from './work-display';
import { DEFAULT_WORKS_SEARCH } from './work-search-params';

export interface WorkStudioHeaderProps {
  readonly work: AdminWorkDetail;
  readonly mainSiteUrl?: string;
  readonly publishPulseKey: number;
  readonly isTogglingStatus: boolean;
  readonly onToggleStatus: () => void;
  readonly onRequestUpload: () => void;
}

export const WorkStudioHeader = ({
  work,
  mainSiteUrl,
  publishPulseKey,
  isTogglingStatus,
  onToggleStatus,
  onRequestUpload,
}: WorkStudioHeaderProps) => {
  const { isPublished, isZeroPublished } = getWorkActionGuards(work);
  const statusMeta = PUBLISH_STATUS_META[work.status];
  const resolvedMainSiteUrl = mainSiteUrl ?? resolveMainSiteUrl();
  const mainSiteWorkUrl = buildMainSiteWorkUrl(resolvedMainSiteUrl, work.contentType, work.id);

  const publishButton = (
    <Button
      className="whitespace-nowrap"
      isDisabled={isZeroPublished}
      isPending={isTogglingStatus}
      size="sm"
      type="button"
      variant="secondary"
      onPress={onToggleStatus}
    >
      <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
      {isPublished ? '转为草稿' : '点亮上架'}
    </Button>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Link
          className="
            inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium text-muted
            transition-colors
            hover:bg-surface-secondary hover:text-foreground
          "
          search={DEFAULT_WORKS_SEARCH}
          to="/works"
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          返回书库
        </Link>
        <span aria-hidden="true" className="text-border">
          /
        </span>
        <span className="truncate text-foreground/80 tabular-nums">作品 #{work.id}</span>
      </div>

      <Card className="border border-border/80 bg-surface p-5">
        <div
          className="
            flex flex-col gap-5
            lg:flex-row lg:items-center lg:justify-between
          "
        >
          <div className="flex min-w-0 items-start gap-4">
            <WorkCover alt={work.title} size="md" src={work.coverUrl} />

            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg/snug font-semibold tracking-tight text-foreground">
                  {work.title}
                </h2>
                <PublishPulse pulseKey={publishPulseKey}>
                  <StatusBadge className="whitespace-nowrap" dot tone={statusMeta.tone}>
                    {statusMeta.label}
                  </StatusBadge>
                </PublishPulse>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
                <span className="inline-flex items-center gap-1">
                  <PenLine aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                  <span>{work.author}</span>
                </span>
                {work.group !== null ? (
                  <span className="inline-flex items-center gap-1">
                    <Users aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                    <span>{work.group}</span>
                  </span>
                ) : null}
                <StatusBadge className="whitespace-nowrap" tone="accent">
                  {CONTENT_TYPE_LABELS[work.contentType]}
                </StatusBadge>
                <StatusBadge className="whitespace-nowrap" tone="neutral">
                  {LENGTH_TYPE_LABELS[work.lengthType]}
                </StatusBadge>
                <StatusBadge className="whitespace-nowrap" tone="neutral">
                  {SERIAL_STATUS_LABELS[work.serialStatus]}
                </StatusBadge>
              </div>

              <div
                className="
                  flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted tabular-nums
                "
              >
                <span className="inline-flex items-center gap-1">
                  <Layers aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                  <span>
                    {work.publishedChapterCount}/{work.totalChapterCount} 话已发布
                  </span>
                  {work.readyDraftChapterCount > 0 ? (
                    <span
                      className="
                        ml-1 rounded-full bg-accent-soft px-1.5 py-0.5 text-2xs font-medium
                        text-accent-soft-foreground
                      "
                    >
                      待发草稿 {work.readyDraftChapterCount}
                    </span>
                  ) : null}
                </span>

                <span
                  className="inline-flex items-center gap-1"
                  title={`作品详情阅读 ${work.viewCount.toLocaleString('zh-CN')} 次 · 章节阅读 ${work.chapterViewCount.toLocaleString('zh-CN')} 次`}
                >
                  <Eye aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                  <span>
                    详情 {formatWorkCount(work.viewCount)} · 章节{' '}
                    {formatWorkCount(work.chapterViewCount)}
                  </span>
                </span>

                {work.lastChapterPublishedAt !== null ? (
                  <span className="inline-flex items-center gap-1">
                    <Clock aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                    <time>
                      最近发章 {formatSiteDateTime(work.lastChapterPublishedAt, 'minute')}
                    </time>
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div
            className="
              flex flex-wrap items-center gap-2
              lg:shrink-0
            "
          >
            {isPublished ? (
              <a
                className={buttonVariants({
                  size: 'sm',
                  variant: 'ghost',
                  className: 'whitespace-nowrap',
                })}
                href={mainSiteWorkUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                <span>主站查看</span>
                <ExternalLink
                  aria-hidden="true"
                  className="size-3.5 opacity-75"
                  strokeWidth={1.75}
                />
              </a>
            ) : (
              <Tooltip delay={150}>
                <Tooltip.Trigger className="inline-flex" role="presentation">
                  <Button
                    className="whitespace-nowrap"
                    isDisabled
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <span>主站查看</span>
                    <ExternalLink
                      aria-hidden="true"
                      className="size-3.5 opacity-75"
                      strokeWidth={1.75}
                    />
                  </Button>
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="text-xs">{WORK_MAIN_SITE_DRAFT_TOOLTIP}</p>
                </Tooltip.Content>
              </Tooltip>
            )}

            {isZeroPublished ? (
              <Tooltip delay={150}>
                <Tooltip.Trigger className="inline-flex" role="presentation">
                  {publishButton}
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="max-w-56 text-xs/relaxed">{WORK_PUBLISH_GUARD_TOOLTIP}</p>
                </Tooltip.Content>
              </Tooltip>
            ) : (
              publishButton
            )}

            <Button
              className="whitespace-nowrap"
              size="sm"
              type="button"
              variant="primary"
              onPress={onRequestUpload}
            >
              <CloudUpload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              上传章节
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
};
