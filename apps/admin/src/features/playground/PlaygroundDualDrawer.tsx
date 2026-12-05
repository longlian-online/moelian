import { Button, Drawer, Separator, toast, Tooltip } from '@heroui/react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  CloudUpload,
  Expand,
  Eye,
  Images,
  Layers,
  Minimize2,
  Plus,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { useState } from 'react';

import { IconBadge } from '@/components/IconBadge';
import { MotionList, MotionListItem } from '@/components/motion/MotionList';
import { StatusBadge } from '@/components/StatusBadge';
import type { StatusBadgeTone } from '@/components/StatusBadge';
import { MOTION_TWEEN } from '@/lib/motion';

import { MOCK_MANGA_PAGES } from './mock-data';
import type { MockUploadTaskItem } from './mock-data';

export interface PlaygroundDualDrawerProps {
  readonly open: boolean;
  readonly tasks: ReadonlyArray<MockUploadTaskItem>;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAddTask: () => void;
  readonly onCompleteTask: (id: string) => void;
  readonly onPublishTask: (id: string) => void;
  readonly onRemoveTask: (id: string) => void;
  readonly onPreviewPage: (pageIndex: number) => void;
}

const TASK_STATUS_META: Record<
  MockUploadTaskItem['status'],
  { readonly label: string; readonly tone: StatusBadgeTone }
> = {
  running: { label: '转码直传中', tone: 'accent' },
  ready: { label: '待发布', tone: 'warning' },
  published: { label: '已发布', tone: 'success' },
};

export const PlaygroundDualDrawer = ({
  open,
  tasks,
  onOpenChange,
  onAddTask,
  onCompleteTask,
  onPublishTask,
  onRemoveTask,
  onPreviewPage,
}: PlaygroundDualDrawerProps) => {
  const [expanded, setExpanded] = useState(false);
  const shouldReduceMotion = useReducedMotion() === true;

  return (
    <Drawer.Backdrop isOpen={open} variant="blur" onOpenChange={onOpenChange}>
      <Drawer.Content placement="right">
        <Drawer.Dialog
          className="studio-dual-drawer flex h-full max-w-none! flex-col rounded-none border-l border-border bg-surface p-0"
          data-expanded={expanded}
          data-testid="dual-upload-drawer"
          style={{
            width: expanded ? 'min(90vw, 1280px)' : 'min(100vw, 680px)',
          }}
        >
          <Drawer.Header className="flex flex-row items-center justify-between gap-3 border-b border-separator px-5 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <IconBadge icon={<CloudUpload strokeWidth={1.75} />} size="md" tone="accent" />
              <div className="min-w-0">
                <Drawer.Heading className="text-base font-semibold text-foreground">
                  全局上传中心
                </Drawer.Heading>
                <p className="mt-0.5 text-xs text-muted">收起后后台持续运行</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" variant="secondary" onPress={() => setExpanded((prev) => !prev)}>
                {expanded ? (
                  <>
                    <Minimize2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    收起理图台
                  </>
                ) : (
                  <>
                    <Expand aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    展开理图台
                  </>
                )}
              </Button>
              <Drawer.CloseTrigger className="static" />
            </div>
          </Drawer.Header>

          <Drawer.Body className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5 lg:flex-row">
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers aria-hidden="true" className="size-4 text-accent" strokeWidth={1.75} />
                  <h3 className="text-sm font-medium text-foreground">
                    批次队列（<span className="tabular-nums">{tasks.length}</span>）
                  </h3>
                </div>
                <Button size="sm" variant="outline" onPress={onAddTask}>
                  <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  新增样板任务
                </Button>
              </div>

              <MotionList className="flex flex-col gap-2.5">
                {tasks.map((task) => {
                  const meta = TASK_STATUS_META[task.status];
                  return (
                    <MotionListItem
                      key={task.id}
                      className="rounded-xl border border-border/80 bg-background/70 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="inline-flex items-center gap-1 text-xs text-muted">
                            <BookOpen aria-hidden="true" className="size-3" strokeWidth={1.75} />
                            <span>{task.workTitle}</span>
                          </p>
                          <p className="mt-0.5 truncate text-sm font-medium text-foreground">
                            {task.chapterTitle}
                          </p>
                        </div>
                        <StatusBadge dot tone={meta.tone}>
                          {meta.label}
                        </StatusBadge>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <Images aria-hidden="true" className="size-3" strokeWidth={1.75} />
                          <span>{task.pageCount} 页 · WebP</span>
                        </span>
                        <span className="font-medium text-foreground">{task.progress}%</span>
                      </div>

                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-tertiary">
                        <div
                          className={`h-full rounded-full transition-transform duration-200 ${
                            task.status === 'published' ? 'bg-success' : 'bg-accent'
                          }`}
                          style={{
                            transform: `scaleX(${task.progress / 100})`,
                            transformOrigin: 'left',
                          }}
                        />
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
                        {task.status === 'running' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => onCompleteTask(task.id)}
                          >
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-3.5"
                              strokeWidth={1.75}
                            />
                            模拟完成
                          </Button>
                        ) : null}
                        {task.status === 'ready' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onPress={() => {
                              onPublishTask(task.id);
                              toast.success(`已发布 ${task.chapterTitle}`);
                            }}
                          >
                            <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                            立即发布
                          </Button>
                        ) : null}
                        <Tooltip delay={150}>
                          <Button
                            aria-label={`移除 ${task.chapterTitle}`}
                            isIconOnly
                            size="sm"
                            variant="ghost"
                            onPress={() => onRemoveTask(task.id)}
                          >
                            <Trash2
                              aria-hidden="true"
                              className="size-3.5 text-muted"
                              strokeWidth={1.75}
                            />
                          </Button>
                          <Tooltip.Content>
                            <p>移除任务</p>
                          </Tooltip.Content>
                        </Tooltip>
                      </div>
                    </MotionListItem>
                  );
                })}
              </MotionList>
            </div>

            <AnimatePresence initial={false}>
              {expanded ? (
                <m.div
                  key="storyboard-panel"
                  animate={{ opacity: 1, x: 0 }}
                  className="flex min-w-0 flex-1 gap-5"
                  exit={
                    shouldReduceMotion
                      ? { opacity: 0, transition: MOTION_TWEEN.fade }
                      : { opacity: 0, x: 10, transition: MOTION_TWEEN.exit }
                  }
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
                  transition={shouldReduceMotion ? MOTION_TWEEN.fade : MOTION_TWEEN.enter}
                >
                  <Separator className="hidden lg:block" orientation="vertical" />
                  <div className="flex min-w-0 flex-1 flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Images
                          aria-hidden="true"
                          className="size-4 text-accent"
                          strokeWidth={1.75}
                        />
                        <h3 className="text-sm font-medium text-foreground">漫画理图台</h3>
                      </div>
                      <span className="text-xs text-muted tabular-nums">
                        {MOCK_MANGA_PAGES.length} 页 · 点击核验
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {MOCK_MANGA_PAGES.map((page, index) => (
                        <button
                          key={page.id}
                          className="studio-cover-hover group relative overflow-hidden rounded-xl border border-border/80 bg-surface-secondary text-left"
                          type="button"
                          onClick={() => onPreviewPage(index)}
                        >
                          <div className="aspect-[278/400] w-full overflow-hidden">
                            <img alt={page.alt} className="size-full object-cover" src={page.src} />
                          </div>
                          <div className="flex items-center justify-between gap-2 bg-surface px-2.5 py-1.5 text-xs">
                            <span className="font-medium text-foreground tabular-nums">
                              {page.title}
                            </span>
                            <Eye
                              aria-hidden="true"
                              className="size-3.5 text-muted transition-colors group-hover:text-accent"
                              strokeWidth={1.75}
                            />
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </m.div>
              ) : null}
            </AnimatePresence>
          </Drawer.Body>

          <Drawer.Footer className="flex items-center justify-between border-t border-separator px-5 py-3.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted tabular-nums">
              {expanded ? (
                <Expand aria-hidden="true" className="size-3.5 text-accent" strokeWidth={1.75} />
              ) : (
                <Minimize2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              )}
              <span>{expanded ? '理图台宽幅 · min(90vw, 1280px)' : '标准态 · 680px'}</span>
            </span>
            <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
              收起到胶囊
            </Button>
          </Drawer.Footer>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
};
