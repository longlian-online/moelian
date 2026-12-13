import { Button, buttonVariants, Tooltip } from '@heroui/react';
import {
  Clock,
  CloudUpload,
  ExternalLink,
  Eye,
  FilePenLine,
  Layers,
  PenLine,
  Send,
  Users,
} from 'lucide-react';

import { PublishPulse } from '@/components/motion/PublishPulse';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkCover } from '@/components/WorkCover';
import { useContextCopy } from '@/hooks/useContextCopy';
import { resolveMainSiteUrl } from '@/lib/env';
import { cn } from '@/lib/tv';
import type { AdminWorkDetail } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

import {
  getWorkActionGuards,
  WORK_MAIN_SITE_DRAFT_TOOLTIP,
  WORK_PUBLISH_GUARD_TOOLTIP,
} from './work-actions';
import {
  buildMainSiteWorkUrl,
  CONTENT_TYPE_BADGE_CLASSES,
  CONTENT_TYPE_LABELS,
  formatWorkCount,
  LENGTH_TYPE_LABELS,
  PUBLISH_STATUS_META,
  SERIAL_STATUS_BADGE_CLASSES,
  SERIAL_STATUS_LABELS,
} from './work-display';

export interface WorkStudioHeaderProps {
  work: AdminWorkDetail;
  mainSiteUrl?: string;
  publishPulseKey: number;
  isTogglingStatus: boolean;
  onToggleStatus: () => void;
  onRequestUpload: () => void;
}

export const WorkStudioHeader = ({
  work,
  mainSiteUrl,
  publishPulseKey,
  isTogglingStatus,
  onToggleStatus,
  onRequestUpload,
}: WorkStudioHeaderProps) => {
  const { createContextCopyHandler } = useContextCopy();
  const { isPublished, isZeroPublished } = getWorkActionGuards(work);
  const statusMeta = PUBLISH_STATUS_META[work.status];
  const resolvedMainSiteUrl = mainSiteUrl ?? resolveMainSiteUrl();
  const mainSiteWorkUrl = buildMainSiteWorkUrl(resolvedMainSiteUrl, work.contentType, work.id);

  const publishButton = (
    <Button
      className={cn(
        'border whitespace-nowrap',
        isPublished
          ? `
            border-warning/35 bg-warning-soft/75 text-warning-soft-foreground
            hover:bg-warning-soft
          `
          : `
            border-success/35 bg-success-soft/75 text-success-soft-foreground
            hover:bg-success-soft
          `,
      )}
      isDisabled={isZeroPublished}
      isPending={isTogglingStatus}
      size="sm"
      type="button"
      variant="secondary"
      onPress={onToggleStatus}
    >
      {isPublished ? (
        <FilePenLine aria-hidden="true" className="size-3.5 text-warning" strokeWidth={1.75} />
      ) : (
        <Send aria-hidden="true" className="size-3.5 text-success" strokeWidth={1.75} />
      )}
      {isPublished ? '草稿' : '发布'}
    </Button>
  );

  return (
    <div
      className="
        flex flex-col gap-3.5
        lg:flex-row lg:items-center lg:justify-between
      "
    >
      <div className="flex min-w-0 items-center gap-3.5">
        <WorkCover alt={work.title} size="sm" src={work.coverUrl} />

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <TruncatedText text={work.title} wrapperClassName="max-w-full min-w-0">
              <h2 className="truncate text-base/snug font-semibold tracking-tight text-foreground">
                <span onContextMenu={createContextCopyHandler(work.title, '作品标题')}>
                  {work.title}
                </span>
              </h2>
            </TruncatedText>
            <PublishPulse pulseKey={publishPulseKey}>
              <StatusBadge className="whitespace-nowrap" dot tone={statusMeta.tone}>
                {statusMeta.label}
              </StatusBadge>
            </PublishPulse>
            <span
              className={cn(
                `
                  inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium
                  whitespace-nowrap
                `,
                CONTENT_TYPE_BADGE_CLASSES[work.contentType],
              )}
            >
              {CONTENT_TYPE_LABELS[work.contentType]}
            </span>
            <StatusBadge className="whitespace-nowrap" tone="neutral">
              {LENGTH_TYPE_LABELS[work.lengthType]}
            </StatusBadge>
            <span
              className={cn(
                `
                  inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium
                  whitespace-nowrap
                `,
                SERIAL_STATUS_BADGE_CLASSES[work.serialStatus],
              )}
            >
              {SERIAL_STATUS_LABELS[work.serialStatus]}
            </span>
          </div>

          <div
            className="
              flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-muted tabular-nums
            "
          >
            <span
              className="inline-flex items-center gap-1"
              onContextMenu={createContextCopyHandler(work.author, '作者')}
            >
              <PenLine aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
              <span>{work.author}</span>
            </span>
            {work.group !== null ? (
              <span
                className="inline-flex items-center gap-1"
                onContextMenu={createContextCopyHandler(work.group, '汉化组')}
              >
                <Users aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                <span>{work.group}</span>
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <Layers aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
              <span>
                {work.publishedChapterCount}/{work.totalChapterCount} 话已发布
              </span>
              {work.readyDraftChapterCount > 0 ? (
                <span
                  className="
                    ml-0.5 rounded-full bg-accent-soft px-1.5 py-0.5 text-2xs font-medium
                    text-accent-soft-foreground
                  "
                >
                  待发草稿 {work.readyDraftChapterCount}
                </span>
              ) : null}
            </span>
            <Tooltip delay={180}>
              <Tooltip.Trigger
                className="inline-flex items-center gap-1"
                role="presentation"
                tabIndex={-1}
              >
                <Eye aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                <span>
                  详情 {formatWorkCount(work.viewCount)} · 章节{' '}
                  {formatWorkCount(work.chapterViewCount)}
                </span>
              </Tooltip.Trigger>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                <p className="text-xs tabular-nums">
                  作品详情阅读 {work.viewCount.toLocaleString('zh-CN')} 次 · 章节阅读{' '}
                  {work.chapterViewCount.toLocaleString('zh-CN')} 次
                </p>
              </Tooltip.Content>
            </Tooltip>
            {work.lastChapterPublishedAt !== null ? (
              <span className="inline-flex items-center gap-1">
                <Clock aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
                <time>最近发章 {formatSiteDateTime(work.lastChapterPublishedAt, 'minute')}</time>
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
            <ExternalLink aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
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
  );
};
