import { Button, Card, toast, Tooltip } from '@heroui/react';
import {
  BookImage,
  BookOpen,
  Clock,
  Eye,
  Feather,
  Layers,
  LayoutGrid,
  Library,
  List,
  Upload,
  Vote,
} from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useState } from 'react';

import { IconBadge } from '@/components/IconBadge';
import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { MotionSize } from '@/components/motion/MotionSize';
import { MotionSwitch } from '@/components/motion/MotionSwitch';
import { StatusBadge } from '@/components/StatusBadge';
import { WorkCover } from '@/components/WorkCover';

import { MOCK_WORKS } from './mock-data';
import type { MockWorkItem } from './mock-data';

export interface PlaygroundWorksSectionProps {
  readonly onOpenUploadDrawer: () => void;
  readonly onJumpToStudio: () => void;
}

type WorksViewMode = 'gallery' | 'table';

const VIEW_TABS: ReadonlyArray<{
  readonly value: WorksViewMode;
  readonly label: string;
  readonly icon: typeof LayoutGrid;
}> = [
  { value: 'gallery', label: '封面画廊', icon: LayoutGrid },
  { value: 'table', label: '紧凑表', icon: List },
];

const renderContentTypePill = (work: MockWorkItem) => (
  <span className="inline-flex items-center gap-1 rounded-md bg-foreground/78 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
    {work.contentType === 'Manga' ? (
      <BookImage aria-hidden="true" className="size-2.5" strokeWidth={2} />
    ) : (
      <Feather aria-hidden="true" className="size-2.5" strokeWidth={2} />
    )}
    <span>{work.contentType === 'Manga' ? '漫' : '文'}</span>
  </span>
);

const renderDraftBadge = (work: MockWorkItem) =>
  work.status === 'Draft' ? (
    <span className="inline-flex items-center gap-1 rounded-md bg-surface/92 px-1.5 py-0.5 text-[11px] font-medium text-foreground shadow-xs ring-1 ring-border/70">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
      <span>草稿</span>
    </span>
  ) : null;

export const PlaygroundWorksSection = ({
  onOpenUploadDrawer,
  onJumpToStudio,
}: PlaygroundWorksSectionProps) => {
  const [viewMode, setViewMode] = useState<WorksViewMode>('gallery');

  return (
    <section className="flex min-w-0 scroll-mt-20 flex-col gap-4" id="section-works">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<Library strokeWidth={1.75} />} size="sm" tone="accent" />
          <h2 className="text-lg font-semibold text-foreground">藏书室</h2>
          <StatusBadge tone="neutral">{MOCK_WORKS.length} 部</StatusBadge>
        </div>

        <LayoutGroup id="playground-works-view">
          <div
            aria-label="书库视图切换"
            className="inline-flex rounded-xl border border-border/80 bg-surface-secondary p-1"
            role="tablist"
          >
            {VIEW_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = viewMode === tab.value;
              return (
                <button
                  key={tab.value}
                  aria-selected={active}
                  className={`relative inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active ? 'text-foreground' : 'text-muted hover:text-foreground'
                  }`}
                  role="tab"
                  type="button"
                  onClick={() => setViewMode(tab.value)}
                >
                  {active ? (
                    <MotionIndicator
                      className="absolute inset-0 rounded-lg bg-surface shadow-xs"
                      layoutId="playground-works-view-pill"
                    />
                  ) : null}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>
      </div>

      <MotionSize>
        <MotionSwitch contentKey={viewMode} distance={6}>
          {viewMode === 'gallery' ? (
            <div
              className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5 lg:gap-5"
              data-testid="works-gallery-grid"
            >
              {MOCK_WORKS.map((work) => {
                const hasPendingDraft = work.totalChapters > work.publishedChapters;
                return (
                  <article key={work.id} className="group flex flex-col gap-2.5">
                    <div className="relative">
                      <WorkCover
                        alt={work.title}
                        badgeTopLeft={renderContentTypePill(work)}
                        badgeTopRight={renderDraftBadge(work)}
                        hoverLift
                        size="fluid"
                        src={work.coverUrl}
                      />
                      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-end gap-1.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100">
                        <Tooltip delay={150}>
                          <Button
                            aria-label={`进入 ${work.title} 工作室`}
                            className="bg-surface/95 shadow-sm"
                            isIconOnly
                            size="sm"
                            variant="secondary"
                            onPress={onJumpToStudio}
                          >
                            <BookOpen className="size-3.5" strokeWidth={1.75} />
                          </Button>
                          <Tooltip.Content>
                            <p>进入工作室</p>
                          </Tooltip.Content>
                        </Tooltip>
                        <Tooltip delay={150}>
                          <Button
                            aria-label={`为 ${work.title} 上传章节`}
                            className="bg-surface/95 shadow-sm"
                            isIconOnly
                            size="sm"
                            variant="secondary"
                            onPress={onOpenUploadDrawer}
                          >
                            <Upload className="size-3.5" strokeWidth={1.75} />
                          </Button>
                          <Tooltip.Content>
                            <p>上传章节</p>
                          </Tooltip.Content>
                        </Tooltip>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1 px-0.5">
                      <h3 className="line-clamp-2 text-sm leading-snug font-medium text-foreground">
                        {work.title}
                      </h3>
                      <p className="truncate text-xs text-muted">
                        {work.author} · {work.lengthLabel} · {work.serialLabel}
                      </p>
                      <div className="flex items-center justify-between gap-2 text-xs text-muted tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Layers
                            aria-hidden="true"
                            className="size-3 opacity-75"
                            strokeWidth={1.75}
                          />
                          <span>
                            {work.publishedChapters}/{work.totalChapters}
                          </span>
                          {hasPendingDraft ? (
                            <span
                              aria-label="存在待发布草稿章节"
                              className="size-1.5 rounded-full bg-accent"
                              title="有待发布草稿章节"
                            />
                          ) : null}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Eye
                            aria-hidden="true"
                            className="size-3 opacity-75"
                            strokeWidth={1.75}
                          />
                          <span>{work.totalReads.toLocaleString('zh-CN')}</span>
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <Card
              className="w-full min-w-0 overflow-hidden border border-border/80 p-0"
              data-testid="works-compact-table"
            >
              <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-separator bg-surface-secondary/60 text-xs font-medium text-muted">
                      <th className="px-4 py-3">作品</th>
                      <th className="px-3 py-3">类型与标签</th>
                      <th className="px-3 py-3 text-right">
                        <span className="inline-flex items-center gap-1">
                          <Layers aria-hidden="true" className="size-3" strokeWidth={1.75} />
                          章节
                        </span>
                      </th>
                      <th className="px-3 py-3 text-right">
                        <span className="inline-flex items-center gap-1">
                          <Vote aria-hidden="true" className="size-3" strokeWidth={1.75} />
                          分类票
                        </span>
                      </th>
                      <th className="px-3 py-3 text-right">
                        <span className="inline-flex items-center gap-1">
                          <Eye aria-hidden="true" className="size-3" strokeWidth={1.75} />
                          阅读
                        </span>
                      </th>
                      <th className="px-3 py-3">
                        <span className="inline-flex items-center gap-1">
                          <Clock aria-hidden="true" className="size-3" strokeWidth={1.75} />
                          最近发章
                        </span>
                      </th>
                      <th className="px-4 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-separator/70">
                    {MOCK_WORKS.map((work) => (
                      <tr key={work.id} className="transition-colors hover:bg-surface-secondary/45">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <WorkCover alt={work.title} size="xs" src={work.coverUrl} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-medium text-foreground">
                                  {work.title}
                                </span>
                                <StatusBadge
                                  tone={work.status === 'Published' ? 'success' : 'neutral'}
                                >
                                  {work.status === 'Published' ? '已上架' : '草稿'}
                                </StatusBadge>
                              </div>
                              <p className="mt-0.5 truncate text-xs text-muted">
                                {work.author} · {work.translator}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              icon={
                                work.contentType === 'Manga' ? (
                                  <BookImage
                                    aria-hidden="true"
                                    className="size-3"
                                    strokeWidth={1.75}
                                  />
                                ) : (
                                  <Feather
                                    aria-hidden="true"
                                    className="size-3"
                                    strokeWidth={1.75}
                                  />
                                )
                              }
                              tone="accent"
                            >
                              {work.contentType === 'Manga' ? '漫画' : '小说'}
                            </StatusBadge>
                            {work.tags.slice(0, 2).map((tag) => (
                              <StatusBadge key={tag} tone="neutral">
                                {tag}
                              </StatusBadge>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {work.publishedChapters} / {work.totalChapters}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{work.readerVotes}</td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums">
                          {work.totalReads.toLocaleString('zh-CN')}
                        </td>
                        <td className="px-3 py-3 text-xs text-muted tabular-nums">
                          {work.lastPublishedAt}
                        </td>
                        <td aria-label="作品操作" className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Tooltip delay={150}>
                              <Button
                                aria-label={`进入 ${work.title} 工作室`}
                                isIconOnly
                                size="sm"
                                variant="ghost"
                                onPress={onJumpToStudio}
                              >
                                <BookOpen className="size-3.5" strokeWidth={1.75} />
                              </Button>
                              <Tooltip.Content>
                                <p>进入工作室</p>
                              </Tooltip.Content>
                            </Tooltip>
                            <Button
                              size="sm"
                              variant="secondary"
                              onPress={() => toast.info(`已选中《${work.title}》准备上传章节`)}
                            >
                              <Upload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                              传章
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </MotionSwitch>
      </MotionSize>
    </section>
  );
};
