import {
  Button,
  buttonVariants,
  Description,
  Dropdown,
  Label,
  Separator,
  Tooltip,
} from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { BookOpen, ExternalLink, MoreHorizontal, Trash2, Upload } from 'lucide-react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef, DataTableSortState } from '@/components/DataTable';
import { StatusBadge } from '@/components/StatusBadge';
import { WorkCover } from '@/components/WorkCover';
import { resolveMainSiteUrl } from '@/lib/env';
import type { AdminWorkListItem } from '@moelian/contracts/admin';
import {
  AdminWorkSortKey,
  formatSiteDateTime,
  SortOrder,
  splitClassificationTags,
  TagKind,
} from '@moelian/contracts/common';

import type { WorkUploadTarget } from './upload-entry';
import {
  getWorkActionGuards,
  WORK_MAIN_SITE_DRAFT_TOOLTIP,
  WORK_PUBLISH_GUARD_TOOLTIP,
} from './work-actions';
import {
  buildMainSiteWorkUrl,
  CONTENT_TYPE_LABELS,
  formatWorkCount,
  isWorkLibrarySortKey,
  LENGTH_TYPE_LABELS,
  PUBLISH_STATUS_META,
  SERIAL_STATUS_LABELS,
} from './work-display';
import type { WorkLibrarySortKey } from './work-display';
import { DEFAULT_WORK_STUDIO_SEARCH, WORKS_PAGE_SIZE_OPTIONS } from './work-search-params';

export interface WorksTableViewProps {
  readonly works: ReadonlyArray<AdminWorkListItem>;
  readonly loading: boolean;
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly sort: WorkLibrarySortKey;
  readonly order: SortOrder;
  readonly pendingWorkId: number | null;
  readonly onPageChange: (page: number) => void;
  readonly onPageSizeChange: (pageSize: number) => void;
  readonly onSortingChange: (sort: WorkLibrarySortKey, order: SortOrder) => void;
  readonly onOpenStudio: (workId: number) => void;
  readonly onRequestUpload: (work: WorkUploadTarget) => void;
  readonly onToggleStatus: (work: AdminWorkListItem) => void;
  readonly onDeleteWork: (work: AdminWorkListItem) => void;
}

interface WorkTableColumnActions {
  readonly mainSiteUrl: string;
  readonly pendingWorkId: number | null;
  readonly onRequestUpload: (work: WorkUploadTarget) => void;
  readonly onToggleStatus: (work: AdminWorkListItem) => void;
  readonly onDeleteWork: (work: AdminWorkListItem) => void;
}

const MAX_VISIBLE_TAGS = 3;

const columnHelper = createDataTableColumnHelper<AdminWorkListItem>();

const createWorkTableColumns = (
  actions: WorkTableColumnActions,
): ReadonlyArray<DataTableColumnDef<AdminWorkListItem>> =>
  columnHelper.columns([
    columnHelper.accessor('title', {
      id: AdminWorkSortKey.title,
      header: '作品',
      enableSorting: true,
      cell: ({ row }) => {
        const work = row.original;
        return (
          <div className="flex min-w-0 items-center gap-2">
            <WorkCover alt={work.title} size="xs" src={work.coverUrl} />
            <div className="min-w-0">
              <Link
                className="
                  block max-w-36 truncate font-medium text-foreground transition-colors
                  hover:text-accent
                  focus-visible:underline focus-visible:outline-none
                "
                params={{ workId: String(work.id) }}
                search={DEFAULT_WORK_STUDIO_SEARCH}
                title={work.title}
                to="/works/$workId"
              >
                {work.title}
              </Link>
              <p className="mt-0.5 max-w-36 truncate text-xs text-muted">
                {work.author}
                {work.group !== null ? ` · ${work.group}` : ''}
                <span className="ml-1 opacity-70">#{work.id}</span>
              </p>
            </div>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'meta',
      header: '类型 / 连载',
      enableSorting: false,
      cell: ({ row }) => {
        const work = row.original;
        return (
          <div className="flex flex-col gap-0.5 whitespace-nowrap">
            <div className="flex items-center gap-1.5">
              <StatusBadge className="whitespace-nowrap" tone="accent">
                {CONTENT_TYPE_LABELS[work.contentType]}
              </StatusBadge>
              <span className="text-xs text-muted">{LENGTH_TYPE_LABELS[work.lengthType]}</span>
            </div>
            <span className="text-2xs text-muted">{SERIAL_STATUS_LABELS[work.serialStatus]}</span>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'tags',
      header: '正式标签',
      enableSorting: false,
      meta: { headerClassName: 'max-w-32' },
      cell: ({ row }) => {
        const { endingTags, genreTags } = splitClassificationTags(row.original.tags);
        const orderedTags = [...endingTags, ...genreTags];
        if (orderedTags.length === 0) {
          return <span className="text-xs text-muted/70">未设标签</span>;
        }
        const visibleTags = orderedTags.slice(0, MAX_VISIBLE_TAGS);
        const overflowTags = orderedTags.slice(MAX_VISIBLE_TAGS);
        return (
          <div className="flex flex-wrap items-center gap-1">
            {visibleTags.map((tag) => (
              <StatusBadge
                key={tag.id}
                className="whitespace-nowrap"
                tone={tag.kind === TagKind.Ending ? 'accent' : 'neutral'}
              >
                {tag.name}
              </StatusBadge>
            ))}
            {overflowTags.length > 0 ? (
              <Tooltip delay={150}>
                <Tooltip.Trigger className="inline-flex">
                  <StatusBadge className="whitespace-nowrap" tone="neutral">
                    +{overflowTags.length}
                  </StatusBadge>
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="max-w-56 text-xs/relaxed">
                    {overflowTags.map((tag) => tag.name).join('、')}
                  </p>
                </Tooltip.Content>
              </Tooltip>
            ) : null}
          </div>
        );
      },
    }),
    columnHelper.accessor('status', {
      header: '状态',
      enableSorting: false,
      cell: ({ row }) => {
        const meta = PUBLISH_STATUS_META[row.original.status];
        return (
          <StatusBadge className="whitespace-nowrap" dot tone={meta.tone}>
            {meta.label}
          </StatusBadge>
        );
      },
    }),
    columnHelper.display({
      id: 'chapters',
      header: '已发 / 总话',
      enableSorting: false,
      meta: { align: 'right' },
      cell: ({ row }) => {
        const work = row.original;
        return (
          <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap tabular-nums">
            <span>
              {work.publishedChapterCount}/{work.totalChapterCount}
            </span>
            {work.readyDraftChapterCount > 0 ? (
              <Tooltip delay={150}>
                <Tooltip.Trigger
                  aria-label={`有 ${work.readyDraftChapterCount} 话待发布草稿`}
                  className="inline-flex size-3 items-center justify-center rounded-full"
                >
                  <span className="size-1.5 rounded-full bg-accent" />
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="text-xs">有 {work.readyDraftChapterCount} 话待发布草稿</p>
                </Tooltip.Content>
              </Tooltip>
            ) : null}
          </span>
        );
      },
    }),
    columnHelper.accessor('classificationCount', {
      header: '投票',
      enableSorting: false,
      meta: { align: 'right' },
      cell: (info) => <span className="tabular-nums">{info.getValue()}</span>,
    }),
    columnHelper.accessor('viewCount', {
      id: AdminWorkSortKey.viewCount,
      header: '累计阅读',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => {
        const work = row.original;
        return (
          <div className="flex flex-col items-end tabular-nums">
            <span
              className="font-medium text-foreground"
              title={`作品详情阅读 ${work.viewCount.toLocaleString('zh-CN')} 次`}
            >
              {formatWorkCount(work.viewCount)}
            </span>
            <span
              className="text-2xs text-muted"
              title={`章节阅读 ${work.chapterViewCount.toLocaleString('zh-CN')} 次`}
            >
              章 {formatWorkCount(work.chapterViewCount)}
            </span>
          </div>
        );
      },
    }),
    columnHelper.accessor('lastChapterPublishedAt', {
      id: AdminWorkSortKey.lastChapterPublishedAt,
      header: '最近发章',
      enableSorting: true,
      cell: ({ row }) => {
        const publishedAt = row.original.lastChapterPublishedAt;
        if (publishedAt === null) {
          return <span className="text-xs text-muted/60">—</span>;
        }
        const formatted = formatSiteDateTime(publishedAt, 'minute');
        const [datePart, timePart] = formatted.split(' ');
        return (
          <time className="flex flex-col text-xs/tight whitespace-nowrap text-muted tabular-nums">
            <span>{datePart}</span>
            {timePart !== undefined ? (
              <span className="text-2xs opacity-80">{timePart}</span>
            ) : null}
          </time>
        );
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: '操作',
      enableSorting: false,
      meta: { align: 'right' },
      cell: ({ row }) => {
        const work = row.original;
        const { isPublished, isZeroPublished, hasChapters } = getWorkActionGuards(work);
        const isBusy = actions.pendingWorkId === work.id;
        const mainSiteWorkUrl = buildMainSiteWorkUrl(
          actions.mainSiteUrl,
          work.contentType,
          work.id,
        );
        const disabledMenuKeys: Array<string> = [];
        if (hasChapters || isBusy) {
          disabledMenuKeys.push('delete');
        }

        const statusButton = (
          <Button
            className="min-w-12 px-2.5 whitespace-nowrap"
            isDisabled={isZeroPublished || isBusy}
            size="sm"
            type="button"
            variant="secondary"
            onPress={() => actions.onToggleStatus(work)}
          >
            {isPublished ? '下架' : '上架'}
          </Button>
        );

        return (
          <div className="inline-flex items-center justify-end gap-0.5">
            <Tooltip delay={150}>
              <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                <Link
                  aria-label={`进入《${work.title}》工作室`}
                  className={buttonVariants({
                    isIconOnly: true,
                    size: 'sm',
                    variant: 'ghost',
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

            <Tooltip delay={150}>
              <Button
                aria-label={`为《${work.title}》上传章节`}
                isIconOnly
                size="sm"
                type="button"
                variant="ghost"
                onPress={() => actions.onRequestUpload(work)}
              >
                <Upload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              </Button>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                <p className="text-xs">传章节</p>
              </Tooltip.Content>
            </Tooltip>

            {isZeroPublished ? (
              <Tooltip delay={150}>
                <Tooltip.Trigger
                  className="inline-flex"
                  role="presentation"
                  onClick={(event) => event.stopPropagation()}
                >
                  {statusButton}
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="max-w-52 text-xs/relaxed">{WORK_PUBLISH_GUARD_TOOLTIP}</p>
                </Tooltip.Content>
              </Tooltip>
            ) : (
              statusButton
            )}

            <Dropdown>
              <Button
                aria-label={`《${work.title}》更多操作`}
                isDisabled={isBusy}
                isIconOnly
                size="sm"
                type="button"
                variant="ghost"
              >
                <MoreHorizontal aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              </Button>
              <Dropdown.Popover className="min-w-52" placement="bottom end">
                <Dropdown.Menu
                  disabledKeys={isPublished ? disabledMenuKeys : ['main-site', ...disabledMenuKeys]}
                  onAction={(actionKey) => {
                    if (actionKey === 'main-site' && isPublished) {
                      window.open(mainSiteWorkUrl, '_blank', 'noopener,noreferrer');
                    } else if (actionKey === 'delete') {
                      actions.onDeleteWork(work);
                    }
                  }}
                >
                  <Dropdown.Item id="main-site" textValue="前往主站查看">
                    <ExternalLink
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted"
                      strokeWidth={1.75}
                    />
                    <div className="flex flex-col">
                      <Label>去主站查看</Label>
                      {!isPublished ? (
                        <Description>{WORK_MAIN_SITE_DRAFT_TOOLTIP}</Description>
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
                        <Description>仍有 {work.totalChapterCount} 话章节，请先清空</Description>
                      ) : null}
                    </div>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        );
      },
    }),
  ]);

export const WorksTableView = ({
  works,
  loading,
  page,
  pageSize,
  total,
  sort,
  order,
  pendingWorkId,
  onPageChange,
  onPageSizeChange,
  onSortingChange,
  onOpenStudio,
  onRequestUpload,
  onToggleStatus,
  onDeleteWork,
}: WorksTableViewProps) => {
  const columns = createWorkTableColumns({
    mainSiteUrl: resolveMainSiteUrl(),
    pendingWorkId,
    onRequestUpload,
    onToggleStatus,
    onDeleteWork,
  });

  const tableSorting: DataTableSortState = {
    id: sort,
    desc: order === SortOrder.desc,
  };

  return (
    <div data-testid="works-compact-table">
      <DataTable
        ariaLabel="作品列表"
        columns={columns}
        data={works}
        density="compact"
        getRowId={(row) => String(row.id)}
        loading={loading}
        pagination={{
          page,
          pageSize,
          total,
          pageSizeOptions: WORKS_PAGE_SIZE_OPTIONS,
          onPageChange,
          onPageSizeChange,
        }}
        skeletonRows={8}
        sorting={tableSorting}
        onRowClick={(work) => onOpenStudio(work.id)}
        onSortingChange={(next) => {
          if (next === null) {
            onSortingChange(AdminWorkSortKey.createdAt, SortOrder.desc);
            return;
          }
          if (isWorkLibrarySortKey(next.id)) {
            onSortingChange(next.id, next.desc ? SortOrder.desc : SortOrder.asc);
          }
        }}
      />
    </div>
  );
};
