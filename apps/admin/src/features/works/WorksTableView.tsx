import { Tooltip } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { ExternalLink, FilePenLine, Send, Trash2, Upload } from 'lucide-react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef, DataTableSortState } from '@/components/DataTable';
import { OverflowBadgeList } from '@/components/OverflowBadgeList';
import { StatusBadge } from '@/components/StatusBadge';
import {
  TableRowActionButton,
  TableRowActionMenu,
  TableRowActions,
  TableRowIconButton,
} from '@/components/TableRowActions';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkCover } from '@/components/WorkCover';
import { useContextCopy } from '@/hooks/useContextCopy';
import type { ContextCopyHandler } from '@/hooks/useContextCopy';
import { resolveMainSiteUrl } from '@/lib/env';
import { cn } from '@/lib/tv';
import type { AdminWorkListItem } from '@moelian/contracts/admin';
import {
  AdminWorkSortKey,
  formatSiteDateTime,
  SortOrder,
  splitClassificationTags,
  TagKind,
} from '@moelian/contracts/common';

import { WORKS_PAGE_SIZE_OPTIONS } from './search';
import {
  getWorkActionGuards,
  WORK_MAIN_SITE_DRAFT_TOOLTIP,
  WORK_PUBLISH_GUARD_TOOLTIP,
} from './work-actions';
import {
  buildMainSiteWorkUrl,
  formatWorkCount,
  isWorkLibrarySortKey,
  LENGTH_TYPE_LABELS,
  PUBLISH_STATUS_META,
} from './work-display';
import type { WorkLibrarySortKey } from './work-display';
import { WorkContentTypeBadge, WorkSerialStatusBadge } from './WorkBadges';

export interface WorksTableViewProps {
  works: Array<AdminWorkListItem>;
  loading: boolean;
  page: number;
  pageSize: number;
  total: number;
  sort: WorkLibrarySortKey;
  order: SortOrder;
  pendingWorkId: number | null;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onSortingChange: (sort: WorkLibrarySortKey, order: SortOrder) => void;
  onOpenStudio: (workId: number) => void;
  onRequestUpload: (work: AdminWorkListItem) => void;
  onToggleStatus: (work: AdminWorkListItem) => void;
  onDeleteWork: (work: AdminWorkListItem) => void;
}

interface WorkTableColumnActions {
  mainSiteUrl: string;
  pendingWorkId: number | null;
  createContextCopyHandler: (text: string | null | undefined, label?: string) => ContextCopyHandler;
  onRequestUpload: (work: AdminWorkListItem) => void;
  onToggleStatus: (work: AdminWorkListItem) => void;
  onDeleteWork: (work: AdminWorkListItem) => void;
}

const MAX_VISIBLE_TAGS = 3;

const columnHelper = createDataTableColumnHelper<AdminWorkListItem>();

const createWorkTableColumns = (
  actions: WorkTableColumnActions,
): Array<DataTableColumnDef<AdminWorkListItem>> =>
  columnHelper.columns([
    columnHelper.accessor('title', {
      id: AdminWorkSortKey.title,
      header: '作品',
      enableSorting: true,
      meta: { skeleton: 'media-title' },
      cell: ({ row }) => {
        const work = row.original;
        const subtitleText = `${work.author}${work.group !== null ? ` · ${work.group}` : ''} #${work.id}`;
        return (
          <div className="flex min-w-0 items-center gap-2">
            <WorkCover alt={work.title} size="xs" src={work.coverUrl} />
            <div className="min-w-0 flex-1">
              <TruncatedText text={work.title}>
                <Link
                  className="
                    block truncate font-medium text-foreground transition-colors
                    hover:text-accent
                    focus-visible:underline focus-visible:outline-none
                  "
                  params={{ workId: String(work.id) }}
                  to="/works/$workId"
                  onContextMenu={actions.createContextCopyHandler(work.title, '作品标题')}
                >
                  {work.title}
                </Link>
              </TruncatedText>
              <TruncatedText className="mt-0.5 text-xs text-muted" text={subtitleText}>
                <p className="mt-0.5 truncate text-xs text-muted">
                  <span onContextMenu={actions.createContextCopyHandler(work.author, '作者')}>
                    {work.author}
                  </span>
                  {work.group !== null ? (
                    <>
                      <span> · </span>
                      <span onContextMenu={actions.createContextCopyHandler(work.group, '汉化组')}>
                        {work.group}
                      </span>
                    </>
                  ) : null}
                  <span className="ml-1 opacity-70">#{work.id}</span>
                </p>
              </TruncatedText>
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor('contentType', {
      id: 'contentType',
      header: '类型',
      enableSorting: false,
      meta: { width: '64px', skeleton: 'badge' },
      cell: ({ getValue }) => <WorkContentTypeBadge contentType={getValue()} />,
    }),
    columnHelper.accessor('lengthType', {
      id: 'lengthType',
      header: '篇幅',
      enableSorting: false,
      meta: { width: '54px', skeleton: 'text' },
      cell: ({ getValue }) => (
        <span className="text-xs whitespace-nowrap text-muted">
          {LENGTH_TYPE_LABELS[getValue()]}
        </span>
      ),
    }),
    columnHelper.accessor('serialStatus', {
      id: 'serialStatus',
      header: '连载',
      enableSorting: false,
      meta: { width: '76px', skeleton: 'badge' },
      cell: ({ getValue }) => <WorkSerialStatusBadge serialStatus={getValue()} />,
    }),
    columnHelper.display({
      id: 'tags',
      header: '正式标签',
      enableSorting: false,
      meta: { width: '200px', skeleton: 'badge' },
      cell: ({ row }) => {
        const { endingTags, genreTags } = splitClassificationTags(row.original.tags);
        const orderedItems = [...endingTags, ...genreTags].map((tag) => ({
          id: tag.id,
          label: tag.name,
          tone: tag.kind === TagKind.Ending ? ('accent' as const) : ('neutral' as const),
        }));
        return <OverflowBadgeList items={orderedItems} maxVisible={MAX_VISIBLE_TAGS} />;
      },
    }),
    columnHelper.accessor('status', {
      header: '状态',
      enableSorting: false,
      meta: { width: '82px', skeleton: 'badge' },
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
      meta: { align: 'right', width: '84px', skeleton: 'number' },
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
      meta: { align: 'right', width: '52px', skeleton: 'number' },
      cell: (info) => <span className="tabular-nums">{info.getValue()}</span>,
    }),
    columnHelper.accessor('viewCount', {
      id: AdminWorkSortKey.viewCount,
      header: '累计阅读',
      enableSorting: true,
      meta: { align: 'right', width: '88px', skeleton: 'number' },
      cell: ({ row }) => {
        const work = row.original;
        return (
          <Tooltip delay={180}>
            <Tooltip.Trigger
              className="inline-flex flex-col items-end tabular-nums"
              role="presentation"
              tabIndex={-1}
            >
              <span className="font-medium text-foreground">{formatWorkCount(work.viewCount)}</span>
              <span className="text-2xs text-muted">
                章 {formatWorkCount(work.chapterViewCount)}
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
        );
      },
    }),
    columnHelper.accessor('lastChapterPublishedAt', {
      id: AdminWorkSortKey.lastChapterPublishedAt,
      header: '最近发章',
      enableSorting: true,
      meta: { width: '96px', skeleton: 'title-sub' },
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
      meta: { align: 'right', width: '176px', skeleton: 'actions' },
      cell: ({ row }) => {
        const work = row.original;
        const { isPublished, isZeroPublished, hasChapters } = getWorkActionGuards(work);
        const isBusy = actions.pendingWorkId === work.id;
        const mainSiteWorkUrl = buildMainSiteWorkUrl(
          actions.mainSiteUrl,
          work.contentType,
          work.id,
        );

        return (
          <TableRowActions>
            <TableRowIconButton
              icon={<Upload strokeWidth={1.75} />}
              label={`为《${work.title}》上传章节`}
              tooltip="传章节"
              onPress={() => actions.onRequestUpload(work)}
            />
            <TableRowActionButton
              className={cn(
                'min-w-16 gap-1 border',
                isPublished
                  ? `
                    border-warning/35 bg-warning-soft/75 text-warning-soft-foreground
                    hover:bg-warning-soft hover:text-warning-soft-foreground
                  `
                  : `
                    border-success/35 bg-success-soft/75 text-success-soft-foreground
                    hover:bg-success-soft hover:text-success-soft-foreground
                  `,
              )}
              isDisabled={isZeroPublished || isBusy}
              tooltip={isZeroPublished ? WORK_PUBLISH_GUARD_TOOLTIP : undefined}
              onPress={() => actions.onToggleStatus(work)}
            >
              {isPublished ? (
                <FilePenLine
                  aria-hidden="true"
                  className="size-3.5 text-warning"
                  strokeWidth={1.75}
                />
              ) : (
                <Send aria-hidden="true" className="size-3.5 text-success" strokeWidth={1.75} />
              )}
              {isPublished ? '草稿' : '发布'}
            </TableRowActionButton>
            <TableRowActionMenu
              ariaLabel={`《${work.title}》更多操作`}
              isDisabled={isBusy}
              items={[
                {
                  id: 'main-site',
                  label: '去主站查看',
                  description: !isPublished ? WORK_MAIN_SITE_DRAFT_TOOLTIP : undefined,
                  icon: <ExternalLink strokeWidth={1.75} />,
                  isDisabled: !isPublished,
                  onAction: () => {
                    window.open(mainSiteWorkUrl, '_blank', 'noopener,noreferrer');
                  },
                },
                {
                  id: 'delete',
                  label: '删除作品',
                  description: hasChapters
                    ? `仍有 ${work.totalChapterCount} 话章节，请先清空`
                    : undefined,
                  icon: <Trash2 strokeWidth={1.75} />,
                  tone: 'danger',
                  isDisabled: hasChapters || isBusy,
                  separatorBefore: true,
                  onAction: () => actions.onDeleteWork(work),
                },
              ]}
              popoverClassName="min-w-52"
            />
          </TableRowActions>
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
  const { createContextCopyHandler } = useContextCopy();
  const columns = createWorkTableColumns({
    mainSiteUrl: resolveMainSiteUrl(),
    pendingWorkId,
    createContextCopyHandler,
    onRequestUpload,
    onToggleStatus,
    onDeleteWork,
  });

  const tableSorting: DataTableSortState = {
    id: sort,
    desc: order === SortOrder.desc,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="works-compact-table">
      <DataTable
        ariaLabel="作品列表"
        columns={columns}
        data={works}
        density="compact"
        fillHeight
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
        tableClassName="min-w-300"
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
