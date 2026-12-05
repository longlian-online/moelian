import { Button, Card, Checkbox, Separator, toast } from '@heroui/react';
import {
  Archive,
  ArrowDownWideNarrow,
  BookImage,
  BookMarked,
  BookOpen,
  ChartColumn,
  Check,
  Clock,
  CloudUpload,
  ExternalLink,
  Eye,
  FileText,
  Images,
  Layers,
  Lock,
  PenLine,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Users,
  Vote,
  X,
} from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useState } from 'react';

import { IconBadge } from '@/components/IconBadge';
import { MotionFloatBar } from '@/components/motion/MotionFloatBar';
import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { MotionList, MotionListItem } from '@/components/motion/MotionList';
import { MotionSize } from '@/components/motion/MotionSize';
import { MotionSwitch } from '@/components/motion/MotionSwitch';
import { PublishPulse } from '@/components/PublishPulse';
import { StatCard } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { WorkCover } from '@/components/WorkCover';
import { confirm } from '@/stores/confirm.store';

import { INITIAL_STUDIO_CHAPTERS, MOCK_WORKS } from './mock-data';
import type { MockChapterItem, MockPublishStatus } from './mock-data';

export interface PlaygroundWorkStudioSectionProps {
  readonly onOpenUploadDrawer: () => void;
  readonly onPreviewChapterPages: (startIndex?: number) => void;
}

type StudioTabKey = 'chapters' | 'info' | 'classification' | 'analytics';

const STUDIO_TABS: ReadonlyArray<{
  readonly key: StudioTabKey;
  readonly label: string;
  readonly icon: typeof Layers;
}> = [
  { key: 'chapters', label: '章节', icon: Layers },
  { key: 'info', label: '资料与标签', icon: FileText },
  { key: 'classification', label: '读者分类', icon: Vote },
  { key: 'analytics', label: '阅读数据', icon: ChartColumn },
];

const INITIAL_READER_GENRES: ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly votes: number;
  readonly adopted: boolean;
}> = [
  { id: 'g-1', name: '校园', votes: 38, adopted: true },
  { id: 'g-2', name: '细水长流', votes: 29, adopted: true },
  { id: 'g-3', name: '双向暗恋', votes: 24, adopted: false },
  { id: 'g-4', name: '音乐社团', votes: 15, adopted: false },
];

const FEATURED_WORK = MOCK_WORKS[0];

export const PlaygroundWorkStudioSection = ({
  onOpenUploadDrawer,
  onPreviewChapterPages,
}: PlaygroundWorkStudioSectionProps) => {
  const [workStatus, setWorkStatus] = useState<MockPublishStatus>('Draft');
  const [pulseKey, setPulseKey] = useState(0);
  const [activeTab, setActiveTab] = useState<StudioTabKey>('chapters');
  const [chapters, setChapters] = useState<ReadonlyArray<MockChapterItem>>(INITIAL_STUDIO_CHAPTERS);
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<number>>([]);
  const [adoptedGenreIds, setAdoptedGenreIds] = useState<ReadonlyArray<string>>(['g-1', 'g-2']);
  const [officialEnding, setOfficialEnding] = useState<'HE' | 'OE'>('HE');

  const publishedCount = chapters.filter((item) => item.status === 'Published').length;
  const selectedSet = new Set(selectedIds);

  const toggleWorkStatus = () => {
    if (workStatus === 'Draft') {
      if (publishedCount === 0) {
        toast.warning('请先发布至少 1 话章节后再上架作品');
        return;
      }
      setWorkStatus('Published');
      setPulseKey((count) => count + 1);
      toast.success('《白夜回声》已点亮上架');
      return;
    }
    setWorkStatus('Draft');
    toast.info('《白夜回声》已切回草稿状态');
  };

  const toggleChapterSelect = (chapterId: number, selected: boolean) => {
    setSelectedIds((prev) => {
      if (selected) {
        return prev.includes(chapterId) ? prev : [...prev, chapterId];
      }
      return prev.filter((id) => id !== chapterId);
    });
  };

  const handleBulkPublish = () => {
    setChapters((prev) =>
      prev.map((chapter) =>
        selectedSet.has(chapter.id) ? { ...chapter, status: 'Published' } : chapter,
      ),
    );
    setPulseKey((count) => count + 1);
    if (workStatus === 'Draft') {
      setWorkStatus('Published');
    }
    toast.success(`已批量发布 ${selectedIds.length} 话章节`);
    setSelectedIds([]);
  };

  const handleBulkUnpublish = async () => {
    const remainingPublished = chapters.filter(
      (chapter) => chapter.status === 'Published' && !selectedSet.has(chapter.id),
    ).length;
    const willAutoDraft = workStatus === 'Published' && remainingPublished === 0;

    if (willAutoDraft) {
      const agreed = await confirm({
        title: '下架最后一话已发布章节？',
        description:
          '继续操作将同步把《白夜回声》转为草稿（从主站下架）。\n下架后读者将暂时无法访问本作，确认继续吗？',
        confirmLabel: '确认下架并转草稿',
        tone: 'danger',
      });
      if (!agreed) {
        return;
      }
      setWorkStatus('Draft');
    }

    setChapters((prev) =>
      prev.map((chapter) =>
        selectedSet.has(chapter.id) ? { ...chapter, status: 'Draft' } : chapter,
      ),
    );
    toast.info(`已将 ${selectedIds.length} 话章节转为草稿`);
    setSelectedIds([]);
  };

  const handleBulkDelete = async () => {
    const agreed = await confirm({
      title: `移除选中的 ${selectedIds.length} 话样板章节？`,
      description: '仅作样板页交互演示，刷新页面即可恢复初始数据。',
      confirmLabel: '确认移除',
      tone: 'danger',
    });
    if (!agreed) {
      return;
    }
    setChapters((prev) => prev.filter((chapter) => !selectedSet.has(chapter.id)));
    toast.danger(`已移除 ${selectedIds.length} 话样板章节`);
    setSelectedIds([]);
  };

  const toggleGenreAdoption = (genreId: string, name: string) => {
    setAdoptedGenreIds((prev) => {
      if (prev.includes(genreId)) {
        toast.info(`已移除正式题材「${name}」`);
        return prev.filter((id) => id !== genreId);
      }
      toast.success(`已采纳「${name}」为正式题材`);
      return [...prev, genreId];
    });
  };

  if (FEATURED_WORK === undefined) {
    return null;
  }

  return (
    <section className="flex scroll-mt-20 flex-col gap-4" id="section-studio">
      <div className="flex items-center gap-2.5">
        <IconBadge icon={<BookMarked strokeWidth={1.75} />} size="sm" tone="accent" />
        <h2 className="text-lg font-semibold text-foreground">单作工作室</h2>
        <StatusBadge tone="neutral">固定书头 · 4 工作区</StatusBadge>
      </div>

      <Card className="overflow-visible border border-border/80 bg-surface">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <WorkCover alt={FEATURED_WORK.title} size="sm" src={FEATURED_WORK.coverUrl} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-base font-semibold text-foreground">
                  {FEATURED_WORK.title}
                </h3>
                <PublishPulse pulseKey={pulseKey}>
                  <StatusBadge dot tone={workStatus === 'Published' ? 'success' : 'neutral'}>
                    {workStatus === 'Published' ? '已上架' : '草稿'}
                  </StatusBadge>
                </PublishPulse>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <span className="inline-flex items-center gap-1">
                  <PenLine aria-hidden="true" className="size-3 opacity-75" strokeWidth={1.75} />
                  <span>{FEATURED_WORK.author}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Users aria-hidden="true" className="size-3 opacity-75" strokeWidth={1.75} />
                  <span>{FEATURED_WORK.translator}</span>
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Layers aria-hidden="true" className="size-3 opacity-75" strokeWidth={1.75} />
                  <span>
                    {publishedCount}/{chapters.length} 话已发布
                  </span>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onPress={toggleWorkStatus}>
              <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              {workStatus === 'Published' ? '转为草稿' : '点亮上架'}
            </Button>
            <Button size="sm" variant="primary" onPress={onOpenUploadDrawer}>
              <CloudUpload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              上传章节
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onPress={() => toast.info('样板模式：将直达主站《白夜回声》作品页')}
            >
              <span>主站查看</span>
              <ExternalLink aria-hidden="true" className="size-3.5 opacity-70" strokeWidth={1.75} />
            </Button>
          </div>
        </div>

        <Separator />

        <LayoutGroup id="playground-studio-tabs">
          <div
            aria-label="单作工作区标签"
            className="flex gap-1 overflow-x-auto border-b border-separator px-5"
            role="tablist"
          >
            {STUDIO_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  aria-selected={active}
                  className={`relative inline-flex shrink-0 items-center gap-1.5 px-3 py-3 text-sm font-medium transition-colors ${
                    active ? 'text-accent' : 'text-muted hover:text-foreground'
                  }`}
                  role="tab"
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                >
                  <Icon aria-hidden="true" className="size-[15px]" strokeWidth={1.75} />
                  <span>{tab.label}</span>
                  {active ? (
                    <MotionIndicator
                      className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-accent"
                      layoutId="playground-studio-tab-indicator"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </LayoutGroup>

        <MotionSize contentClassName="p-5">
          <MotionSwitch contentKey={activeTab} distance={5}>
            {activeTab === 'chapters' ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <ArrowDownWideNarrow
                      aria-hidden="true"
                      className="size-3.5 opacity-75"
                      strokeWidth={1.75}
                    />
                    <span>最新话置顶 · 勾选批量操作</span>
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Layers aria-hidden="true" className="size-3 opacity-75" strokeWidth={1.75} />
                    <span>共 {chapters.length} 话</span>
                  </span>
                </div>

                <MotionList className="flex flex-col overflow-hidden rounded-xl border border-border/75">
                  {chapters.map((chapter) => {
                    const checked = selectedSet.has(chapter.id);
                    return (
                      <MotionListItem
                        key={chapter.id}
                        className={`flex flex-wrap items-center justify-between gap-3 border-b border-separator/70 px-4 py-3 text-sm transition-colors last:border-b-0 ${
                          checked ? 'bg-accent-soft/45' : 'bg-surface hover:bg-surface-secondary/50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Checkbox
                            aria-label={`选择 ${chapter.title}`}
                            isSelected={checked}
                            variant="secondary"
                            onChange={(nextSelected) =>
                              toggleChapterSelect(chapter.id, nextSelected)
                            }
                          >
                            <Checkbox.Content>
                              <Checkbox.Control className="border border-border">
                                <Checkbox.Indicator />
                              </Checkbox.Control>
                            </Checkbox.Content>
                          </Checkbox>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{chapter.title}</p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <Images
                                  aria-hidden="true"
                                  className="size-3 opacity-75"
                                  strokeWidth={1.75}
                                />
                                <span>{chapter.pageCount}P</span>
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Eye
                                  aria-hidden="true"
                                  className="size-3 opacity-75"
                                  strokeWidth={1.75}
                                />
                                <span>{chapter.readCount.toLocaleString('zh-CN')}</span>
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Clock
                                  aria-hidden="true"
                                  className="size-3 opacity-75"
                                  strokeWidth={1.75}
                                />
                                <time>{chapter.publishedAt}</time>
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <StatusBadge
                            dot
                            tone={chapter.status === 'Published' ? 'success' : 'neutral'}
                          >
                            {chapter.status === 'Published' ? '已发布' : '草稿'}
                          </StatusBadge>
                          <Button
                            size="sm"
                            variant="ghost"
                            onPress={() => onPreviewChapterPages(0)}
                          >
                            <Eye aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                            核验
                          </Button>
                        </div>
                      </MotionListItem>
                    );
                  })}
                </MotionList>
              </div>
            ) : null}

            {activeTab === 'info' ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-border/75 bg-background/60 p-4">
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                    <BookImage aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>作品类型</span>
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StatusBadge
                      icon={<BookImage aria-hidden="true" className="size-3" strokeWidth={1.75} />}
                      tone="accent"
                    >
                      漫画
                    </StatusBadge>
                    <span className="inline-flex items-center gap-1 text-xs text-muted">
                      <Lock aria-hidden="true" className="size-3" strokeWidth={1.75} />
                      已有章节时不可切换类型
                    </span>
                  </div>
                  <p className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                    <Tag aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>正式题材与结局</span>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <StatusBadge tone="neutral">校园</StatusBadge>
                    <StatusBadge tone="neutral">细水长流</StatusBadge>
                    <StatusBadge tone="success">结局：{officialEnding}</StatusBadge>
                  </div>
                </div>
                <div className="rounded-xl border border-border/75 bg-background/60 p-4">
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                    <FileText aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>简介预览</span>
                  </p>
                  <p className="mt-2 text-sm leading-relaxed text-foreground">
                    在海风常年吹拂的旧校舍琴房里，两位高二女生因为一册夹着借书卡的乐谱相识。
                    从夏末蝉鸣到冬日白夜，细腻记录她们慢慢靠近彼此的日常与心事。
                  </p>
                </div>
              </div>
            ) : null}

            {activeTab === 'classification' ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/75 bg-background/60 p-4">
                  <div className="flex items-center gap-3">
                    <IconBadge icon={<Vote strokeWidth={1.75} />} size="sm" tone="accent" />
                    <div>
                      <p className="text-xs text-muted">结局投票汇总（每作互斥 1 个结局）</p>
                      <p className="mt-0.5 text-sm font-medium text-foreground">
                        当前正式结局：<span className="text-accent">{officialEnding}</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant={officialEnding === 'HE' ? 'primary' : 'secondary'}
                      onPress={() => {
                        setOfficialEnding('HE');
                        toast.success('已将正式结局设为 HE（52 票）');
                      }}
                    >
                      HE · 52 票
                    </Button>
                    <Button
                      size="sm"
                      variant={officialEnding === 'OE' ? 'primary' : 'secondary'}
                      onPress={() => {
                        setOfficialEnding('OE');
                        toast.info('已将正式结局替换为 OE（12 票）');
                      }}
                    >
                      OE · 12 票
                    </Button>
                  </div>
                </div>

                <div className="divide-y divide-separator/70 overflow-hidden rounded-xl border border-border/75">
                  {INITIAL_READER_GENRES.map((genre) => {
                    const adopted = adoptedGenreIds.includes(genre.id);
                    return (
                      <div
                        key={genre.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                      >
                        <div className="flex items-center gap-2.5">
                          <Tag
                            aria-hidden="true"
                            className="size-3.5 text-muted"
                            strokeWidth={1.75}
                          />
                          <span className="font-medium text-foreground">{genre.name}</span>
                          <span className="text-xs text-muted tabular-nums">{genre.votes} 票</span>
                        </div>
                        <Button
                          size="sm"
                          variant={adopted ? 'secondary' : 'outline'}
                          onPress={() => toggleGenreAdoption(genre.id, genre.name)}
                        >
                          {adopted ? (
                            <>
                              <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                              已采纳
                            </>
                          ) : (
                            <>
                              <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                              原地采纳
                            </>
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {activeTab === 'analytics' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {chapters.slice(0, 3).map((chapter) => (
                  <StatCard
                    key={chapter.id}
                    icon={<BookOpen strokeWidth={1.75} />}
                    label={chapter.title}
                    progress={{
                      label: `完读率 ${chapter.completionRate}%`,
                      percent: chapter.completionRate,
                    }}
                    tone={chapter.completionRate >= 80 ? 'success' : 'accent'}
                    value={chapter.readCount}
                  />
                ))}
              </div>
            ) : null}
          </MotionSwitch>
        </MotionSize>

        <div className="pointer-events-none sticky bottom-5 z-20 flex h-0 items-end justify-center overflow-visible px-4">
          <MotionFloatBar
            className="pointer-events-auto flex translate-y-3 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-overlay/96 px-4 py-2.5 shadow-[var(--overlay-shadow)] backdrop-blur-md"
            testId="chapter-bulk-floating-bar"
            visible={activeTab === 'chapters' && selectedIds.length > 0}
          >
            <span className="text-sm font-medium text-foreground tabular-nums">
              已选 <strong className="text-accent">{selectedIds.length}</strong> 话
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" onPress={handleBulkPublish}>
                <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                批量发布
              </Button>
              <Button size="sm" variant="secondary" onPress={() => void handleBulkUnpublish()}>
                <Archive aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                转草稿
              </Button>
              <Button size="sm" variant="danger-soft" onPress={() => void handleBulkDelete()}>
                <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                删除
              </Button>
              <Button size="sm" variant="ghost" onPress={() => setSelectedIds([])}>
                <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                取消
              </Button>
            </div>
          </MotionFloatBar>
        </div>
      </Card>
    </section>
  );
};
