import {
  Button,
  buttonVariants,
  Description,
  Dropdown,
  Label,
  ListBox,
  Pagination,
  Select,
  Separator,
  Skeleton,
  Tooltip,
} from '@heroui/react';
import { Link } from '@tanstack/react-router';
import {
  BookImage,
  BookOpen,
  ExternalLink,
  Eye,
  Feather,
  Layers,
  MoreHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';

import { buildPaginationRange } from '@/components/DataTable';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/StudioSelect';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkCover } from '@/components/WorkCover';
import { resolveMainSiteUrl } from '@/lib/env';
import { cn } from '@/lib/tv';
import type { AdminWorkListItem } from '@moelian/contracts/admin';
import { ContentType, PublishStatus } from '@moelian/contracts/common';

import type { WorkUploadTarget } from './upload-entry';
import {
  getWorkActionGuards,
  WORK_MAIN_SITE_DRAFT_TOOLTIP,
  WORK_PUBLISH_GUARD_TOOLTIP,
} from './work-actions';
import {
  buildMainSiteWorkUrl,
  CONTENT_TYPE_SHORT_LABELS,
  formatWorkCount,
  LENGTH_TYPE_LABELS,
  SERIAL_STATUS_LABELS,
} from './work-display';
import { DEFAULT_WORK_STUDIO_SEARCH, WORKS_PAGE_SIZE_OPTIONS } from './work-search-params';

export interface WorksGalleryGridProps {
  readonly works: ReadonlyArray<AdminWorkListItem>;
  readonly loading: boolean;
  readonly pendingWorkId: number | null;
  readonly onRequestUpload: (work: WorkUploadTarget) => void;
  readonly onToggleStatus: (work: AdminWorkListItem) => void;
  readonly onDeleteWork: (work: AdminWorkListItem) => void;
}

export interface WorksGalleryPaginationBarProps {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onPageChange: (page: number) => void;
  readonly onPageSizeChange: (pageSize: number) => void;
}

const SKELETON_CARD_COUNT = 12;

const renderContentTypePill = (work: AdminWorkListItem) => (
  <span
    className="
      inline-flex items-center gap-1 rounded-md bg-foreground/78 px-1.5 py-0.5 text-2xs font-medium
      text-on-scrim backdrop-blur-xs
    "
  >
    {work.contentType === ContentType.Manga ? (
      <BookImage aria-hidden="true" className="size-2.5" strokeWidth={2} />
    ) : (
      <Feather aria-hidden="true" className="size-2.5" strokeWidth={2} />
    )}
    <span>{CONTENT_TYPE_SHORT_LABELS[work.contentType]}</span>
  </span>
);

const renderDraftBadge = (work: AdminWorkListItem) =>
  work.status === PublishStatus.Draft ? (
    <span
      className="
        inline-flex items-center gap-1 rounded-md bg-surface/92 px-1.5 py-0.5 text-2xs font-medium
        whitespace-nowrap text-foreground shadow-xs ring-1 ring-border/70
      "
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
      <span>草稿</span>
    </span>
  ) : null;

const buildHealthHint = (work: AdminWorkListItem): string => {
  const hints: Array<string> = [];
  if (work.readyDraftChapterCount > 0) {
    hints.push(`待发布草稿 ${work.readyDraftChapterCount} 话`);
  }
  if (work.classificationCount > 0) {
    hints.push(`读者分类投票 ${work.classificationCount} 条`);
  }
  return hints.join(' · ');
};

export const WorksGalleryPaginationBar = ({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
}: WorksGalleryPaginationBarProps) => {
  const pageCount = total > 0 ? Math.max(1, Math.ceil(total / Math.max(1, pageSize))) : 0;
  if (total <= 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Select
        aria-label="每页显示条数"
        className="w-28"
        value={String(pageSize)}
        variant="secondary"
        onChange={(nextKey) => {
          if (typeof nextKey === 'string' || typeof nextKey === 'number') {
            const parsed = Number(nextKey);
            if (Number.isInteger(parsed) && parsed > 0) {
              onPageSizeChange(parsed);
            }
          }
        }}
      >
        <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
          <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {WORKS_PAGE_SIZE_OPTIONS.map((option) => (
              <ListBox.Item key={option} id={String(option)} textValue={`${option} 条/页`}>
                {option} 条/页
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>

      <Pagination className="w-auto flex-wrap justify-end gap-3" size="sm">
        <Pagination.Summary className="text-xs text-muted tabular-nums">
          共 {total} 部，第 {page} / {pageCount} 页
        </Pagination.Summary>
        {pageCount > 1 ? (
          <Pagination.Content>
            <Pagination.Item>
              <Pagination.Previous
                aria-label="上一页"
                isDisabled={page <= 1}
                onPress={() => onPageChange(page - 1)}
              >
                <Pagination.PreviousIcon />
                <span>上一页</span>
              </Pagination.Previous>
            </Pagination.Item>

            {buildPaginationRange(page, pageCount).map((item, index) => (
              <Pagination.Item key={item === 'ellipsis' ? `ellipsis-${index}` : item}>
                {item === 'ellipsis' ? (
                  <Pagination.Ellipsis />
                ) : (
                  <Pagination.Link isActive={item === page} onPress={() => onPageChange(item)}>
                    {item}
                  </Pagination.Link>
                )}
              </Pagination.Item>
            ))}

            <Pagination.Item>
              <Pagination.Next
                aria-label="下一页"
                isDisabled={page >= pageCount}
                onPress={() => onPageChange(page + 1)}
              >
                <span>下一页</span>
                <Pagination.NextIcon />
              </Pagination.Next>
            </Pagination.Item>
          </Pagination.Content>
        ) : null}
      </Pagination>
    </div>
  );
};

export const WorksGalleryGrid = ({
  works,
  loading,
  pendingWorkId,
  onRequestUpload,
  onToggleStatus,
  onDeleteWork,
}: WorksGalleryGridProps) => {
  const mainSiteUrl = resolveMainSiteUrl();
  const isInitialLoading = loading && works.length === 0;
  const isRefetching = loading && works.length > 0;

  return (
    <div aria-busy={loading || undefined} className="flex flex-col">
      <div
        className={cn(
          `
            grid grid-cols-2 gap-5 transition-opacity duration-state
            @sm:grid-cols-3
            @2xl:grid-cols-4
            @4xl:grid-cols-5
            @6xl:grid-cols-6
          `,
          isRefetching ? 'opacity-60' : 'opacity-100',
        )}
        data-testid="works-gallery-grid"
      >
        {isInitialLoading
          ? Array.from({ length: SKELETON_CARD_COUNT }, (_, index) => (
              <div key={`work-skeleton-${index}`} className="flex flex-col gap-2.5">
                <Skeleton className="aspect-278/400 w-full rounded-lg" />
                <Skeleton className="h-4 w-4/5 rounded-md" />
                <Skeleton className="h-3 w-3/5 rounded-md" />
                <Skeleton className="h-3 w-full rounded-md" />
              </div>
            ))
          : works.map((work) => {
              const { isPublished, isZeroPublished, hasChapters } = getWorkActionGuards(work);
              const isBusy = pendingWorkId === work.id;
              const healthHint = buildHealthHint(work);
              const disabledMenuKeys: Array<string> = [];
              if (isZeroPublished || isBusy) {
                disabledMenuKeys.push('toggle-status');
              }
              if (hasChapters || isBusy) {
                disabledMenuKeys.push('delete');
              }
              const mainSiteWorkUrl = buildMainSiteWorkUrl(mainSiteUrl, work.contentType, work.id);

              return (
                <article key={work.id} className="group flex min-w-0 flex-col gap-2.5">
                  <div className="relative">
                    <Link
                      aria-label={`打开《${work.title}》工作室`}
                      className="
                        block w-full rounded-lg
                        focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                      "
                      params={{ workId: String(work.id) }}
                      search={DEFAULT_WORK_STUDIO_SEARCH}
                      to="/works/$workId"
                    >
                      <WorkCover
                        alt={work.title}
                        badgeTopLeft={renderContentTypePill(work)}
                        badgeTopRight={renderDraftBadge(work)}
                        hoverLift
                        size="fluid"
                        src={work.coverUrl}
                      />
                    </Link>

                    <div
                      className="
                        pointer-events-auto absolute inset-x-2 bottom-2 z-20 flex items-center
                        justify-end gap-1 transition-opacity duration-state
                        mouse:opacity-0
                        mouse:group-focus-within:opacity-100
                        mouse:group-hover:opacity-100
                      "
                    >
                      <Tooltip delay={150}>
                        <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                          <Link
                            aria-label={`进入《${work.title}》工作室`}
                            className={buttonVariants({
                              isIconOnly: true,
                              size: 'sm',
                              variant: 'secondary',
                              className: 'size-7 min-w-7 bg-surface/95 shadow-xs',
                            })}
                            params={{ workId: String(work.id) }}
                            search={DEFAULT_WORK_STUDIO_SEARCH}
                            to="/works/$workId"
                          >
                            <BookOpen aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                          </Link>
                        </Tooltip.Trigger>
                        <Tooltip.Content showArrow>
                          <Tooltip.Arrow />
                          <p className="text-xs">进工作室</p>
                        </Tooltip.Content>
                      </Tooltip>

                      {isPublished ? (
                        <Tooltip delay={150}>
                          <Tooltip.Trigger
                            className="inline-flex"
                            role="presentation"
                            tabIndex={-1}
                          >
                            <a
                              aria-label={`前往主站查看《${work.title}》`}
                              className={buttonVariants({
                                isIconOnly: true,
                                size: 'sm',
                                variant: 'secondary',
                                className: 'size-7 min-w-7 bg-surface/95 shadow-xs',
                              })}
                              href={mainSiteWorkUrl}
                              rel="noopener noreferrer"
                              target="_blank"
                            >
                              <ExternalLink
                                aria-hidden="true"
                                className="size-3.5"
                                strokeWidth={1.75}
                              />
                            </a>
                          </Tooltip.Trigger>
                          <Tooltip.Content showArrow>
                            <Tooltip.Arrow />
                            <p className="text-xs">去主站</p>
                          </Tooltip.Content>
                        </Tooltip>
                      ) : (
                        <Tooltip delay={150}>
                          <Tooltip.Trigger className="inline-flex" role="presentation">
                            <Button
                              aria-label={`《${work.title}》尚未上架`}
                              className="size-7 min-w-7 bg-surface/90 shadow-xs"
                              isDisabled
                              isIconOnly
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              <ExternalLink
                                aria-hidden="true"
                                className="size-3.5"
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

                      <Tooltip delay={150}>
                        <Button
                          aria-label={`为《${work.title}》上传章节`}
                          className="size-7 min-w-7 bg-surface/95 shadow-xs"
                          isIconOnly
                          size="sm"
                          type="button"
                          variant="secondary"
                          onPress={() => onRequestUpload(work)}
                        >
                          <Upload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        </Button>
                        <Tooltip.Content showArrow>
                          <Tooltip.Arrow />
                          <p className="text-xs">传章节</p>
                        </Tooltip.Content>
                      </Tooltip>

                      <Dropdown>
                        <Button
                          aria-label={`《${work.title}》更多操作`}
                          className="size-7 min-w-7 bg-surface/95 shadow-xs"
                          isDisabled={isBusy}
                          isIconOnly
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          <MoreHorizontal
                            aria-hidden="true"
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
                        </Button>
                        <Dropdown.Popover className="min-w-52" placement="bottom end">
                          <Dropdown.Menu
                            disabledKeys={disabledMenuKeys}
                            onAction={(actionKey) => {
                              if (actionKey === 'toggle-status') {
                                onToggleStatus(work);
                              } else if (actionKey === 'delete') {
                                onDeleteWork(work);
                              }
                            }}
                          >
                            <Dropdown.Item
                              id="toggle-status"
                              textValue={isPublished ? '转为草稿' : '上架作品'}
                            >
                              <Sparkles
                                aria-hidden="true"
                                className="size-4 shrink-0 text-muted"
                                strokeWidth={1.75}
                              />
                              <div className="flex flex-col">
                                <Label>{isPublished ? '转为草稿' : '点亮上架'}</Label>
                                {isZeroPublished ? (
                                  <Description>{WORK_PUBLISH_GUARD_TOOLTIP}</Description>
                                ) : null}
                              </div>
                            </Dropdown.Item>
                            <Separator />
                            <Dropdown.Item id="delete" textValue="删除作品" variant="danger">
                              <Trash2
                                aria-hidden="true"
                                className="size-4 shrink-0 text-danger"
                                strokeWidth={1.75}
                              />
                              <div className="flex flex-col">
                                <Label>删除作品</Label>
                                {hasChapters ? (
                                  <Description>
                                    仍有 {work.totalChapterCount} 话章节，请先清空
                                  </Description>
                                ) : null}
                              </div>
                            </Dropdown.Item>
                          </Dropdown.Menu>
                        </Dropdown.Popover>
                      </Dropdown>
                    </div>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1 px-0.5">
                    <TruncatedText lines={2} text={work.title}>
                      <Link
                        className="
                          line-clamp-2 text-sm/snug font-medium text-foreground transition-colors
                          hover:text-accent
                          focus-visible:underline focus-visible:outline-none
                        "
                        params={{ workId: String(work.id) }}
                        search={DEFAULT_WORK_STUDIO_SEARCH}
                        to="/works/$workId"
                      >
                        {work.title}
                      </Link>
                    </TruncatedText>

                    <TruncatedText
                      className="text-xs text-muted"
                      text={`${work.author} · ${LENGTH_TYPE_LABELS[work.lengthType]} · ${SERIAL_STATUS_LABELS[work.serialStatus]}`}
                    />

                    <div
                      className="
                        flex items-center justify-between gap-2 text-xs text-muted tabular-nums
                      "
                    >
                      <span className="inline-flex items-center gap-1">
                        <Layers
                          aria-hidden="true"
                          className="size-3 opacity-75"
                          strokeWidth={1.75}
                        />
                        <span>
                          {work.publishedChapterCount}/{work.totalChapterCount} 话
                        </span>
                        {healthHint.length > 0 ? (
                          <Tooltip delay={150}>
                            <Tooltip.Trigger
                              aria-label={healthHint}
                              className="
                                inline-flex size-3 items-center justify-center rounded-full
                              "
                            >
                              <span className="size-1.5 rounded-full bg-accent" />
                            </Tooltip.Trigger>
                            <Tooltip.Content showArrow>
                              <Tooltip.Arrow />
                              <p className="text-xs">{healthHint}</p>
                            </Tooltip.Content>
                          </Tooltip>
                        ) : null}
                      </span>

                      <Tooltip delay={180}>
                        <Tooltip.Trigger
                          className="inline-flex items-center gap-1"
                          role="presentation"
                          tabIndex={-1}
                        >
                          <Eye
                            aria-hidden="true"
                            className="size-3 opacity-75"
                            strokeWidth={1.75}
                          />
                          <span>{formatWorkCount(work.viewCount)}</span>
                        </Tooltip.Trigger>
                        <Tooltip.Content showArrow>
                          <Tooltip.Arrow />
                          <p className="text-xs tabular-nums">
                            作品详情阅读 {work.viewCount.toLocaleString('zh-CN')} 次
                          </p>
                        </Tooltip.Content>
                      </Tooltip>
                    </div>
                  </div>
                </article>
              );
            })}
      </div>
    </div>
  );
};
