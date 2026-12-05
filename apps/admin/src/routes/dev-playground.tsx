import { Avatar, Button, Popover, Separator, toast } from '@heroui/react';
import { createFileRoute } from '@tanstack/react-router';
import {
  ChevronUp,
  CircleCheck,
  CircleDot,
  KeyRound,
  Loader,
  LogOut,
  PanelRightOpen,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useState } from 'react';

import { AppShell } from '@/app/AppShell';
import type { AppNavPath } from '@/app/AppShell';
import { IconBadge } from '@/components/IconBadge';
import { Lightbox } from '@/components/Lightbox';
import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { StatusBadge } from '@/components/StatusBadge';
import { INITIAL_UPLOAD_TASKS, MOCK_MANGA_PAGES } from '@/features/playground/mock-data';
import type { MockUploadCapsuleMode, MockUploadTaskItem } from '@/features/playground/mock-data';
import { PlaygroundChartSection } from '@/features/playground/PlaygroundChartSection';
import { PlaygroundDualDrawer } from '@/features/playground/PlaygroundDualDrawer';
import { PlaygroundFeedbackStatesSection } from '@/features/playground/PlaygroundFeedbackStatesSection';
import { PlaygroundUploadCapsule } from '@/features/playground/PlaygroundUploadCapsule';
import { PlaygroundWorksSection } from '@/features/playground/PlaygroundWorksSection';
import { PlaygroundWorkStudioSection } from '@/features/playground/PlaygroundWorkStudioSection';
import { useUiStore } from '@/stores/ui.store';

const NAV_SECTION_MAP: Record<AppNavPath, { readonly title: string; readonly sectionId: string }> =
  {
    '/': { title: '今日书房 · 视觉样板', sectionId: 'section-overview' },
    '/works': { title: '藏书室 · 视觉样板', sectionId: 'section-works' },
    '/tags': { title: '单作工作室 · 视觉样板', sectionId: 'section-studio' },
    '/feedback': { title: '读者来信 · 视觉样板', sectionId: 'section-feedback' },
    '/admins': { title: '设计系统检验 · 视觉样板', sectionId: 'section-tokens' },
  };

const CAPSULE_MODES: ReadonlyArray<{
  readonly mode: MockUploadCapsuleMode;
  readonly label: string;
  readonly icon: typeof CircleDot;
}> = [
  { mode: 'idle', label: '空闲', icon: CircleDot },
  { mode: 'running', label: '上传 68%', icon: Loader },
  { mode: 'ready', label: '待发 3 话', icon: CircleCheck },
];

const scrollToSection = (sectionId: string): void => {
  const target = document.getElementById(sectionId);
  if (target === null) {
    return;
  }
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
};

const PlaygroundMemberMenu = () => {
  const sidebarCollapsed = useUiStore((state) => state.sidebarCollapsed);

  return (
    <Popover>
      <Popover.Trigger
        aria-label="当前站务成员菜单"
        className={`flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-surface-secondary ${
          sidebarCollapsed ? 'justify-center' : ''
        }`}
      >
        <Avatar color="accent" size="sm" variant="soft">
          <Avatar.Fallback>莲</Avatar.Fallback>
        </Avatar>
        {sidebarCollapsed ? null : (
          <>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">编辑小莲</p>
              <p className="truncate text-xs text-muted">@studio_editor</p>
            </div>
            <ChevronUp
              aria-hidden="true"
              className="size-4 shrink-0 text-muted"
              strokeWidth={1.75}
            />
          </>
        )}
      </Popover.Trigger>
      <Popover.Content className="w-56 p-0" placement="top start">
        <Popover.Dialog className="p-2">
          <div className="px-2.5 py-2">
            <p className="text-sm font-medium text-foreground">编辑小莲</p>
            <p className="text-xs text-muted">站务工作室成员（平等协作）</p>
          </div>
          <Separator className="my-1" />
          <div className="flex flex-col gap-0.5">
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-surface-secondary"
              type="button"
              onClick={() => toast.info('样板预览：个人资料与头像弹窗将在 Slice 4 实接')}
            >
              <UserRound aria-hidden="true" className="size-4 text-muted" strokeWidth={1.75} />
              修改个人资料
            </button>
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-surface-secondary"
              type="button"
              onClick={() => toast.info('样板预览：修改密码弹窗将在 Slice 4 实接')}
            >
              <KeyRound aria-hidden="true" className="size-4 text-muted" strokeWidth={1.75} />
              修改密码
            </button>
            <Separator className="my-1" />
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-danger transition-colors hover:bg-danger-soft"
              type="button"
              onClick={() => toast.warning('样板预览：退出登录将清空内存令牌并广播兄弟页')}
            >
              <LogOut aria-hidden="true" className="size-4" strokeWidth={1.75} />
              退出登录
            </button>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
};

const DevPlaygroundPage = () => {
  const [activePath, setActivePath] = useState<AppNavPath>('/works');
  const [capsuleMode, setCapsuleMode] = useState<MockUploadCapsuleMode>('running');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tasks, setTasks] = useState<ReadonlyArray<MockUploadTaskItem>>(INITIAL_UPLOAD_TASKS);
  const [taskSeq, setTaskSeq] = useState(4);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  const readyCount = tasks.filter((item) => item.status === 'ready').length;

  const handleNavigate = (path: AppNavPath) => {
    setActivePath(path);
    scrollToSection(NAV_SECTION_MAP[path].sectionId);
  };

  const handleOpenLightboxAt = (startIndex = 0) => {
    setLightboxIndex(startIndex);
    setLightboxOpen(true);
  };

  const handleAddTask = () => {
    const nextNumber = taskSeq;
    setTaskSeq((seq) => seq + 1);
    const nextTask: MockUploadTaskItem = {
      id: `task-${nextNumber}`,
      workTitle: '雨季列车停靠站',
      chapterTitle: `第 ${nextNumber} 话 · 站台霓虹与雨伞`,
      pageCount: 24,
      progress: 42,
      status: 'running',
    };
    setTasks((prev) => [nextTask, ...prev]);
    setCapsuleMode('running');
  };

  const handleCompleteTask = (taskId: string) => {
    setTasks((prev) =>
      prev.map((task) => (task.id === taskId ? { ...task, progress: 100, status: 'ready' } : task)),
    );
    setCapsuleMode('ready');
  };

  const handlePublishTask = (taskId: string) => {
    setTasks((prev) =>
      prev.map((task) => (task.id === taskId ? { ...task, status: 'published' } : task)),
    );
  };

  const handleRemoveTask = (taskId: string) => {
    setTasks((prev) => prev.filter((task) => task.id !== taskId));
  };

  return (
    <AppShell
      activePath={activePath}
      mainSiteUrl="https://moelian.online/"
      memberSlot={<PlaygroundMemberMenu />}
      overlaySlot={
        <>
          <PlaygroundDualDrawer
            open={drawerOpen}
            tasks={tasks}
            onAddTask={handleAddTask}
            onCompleteTask={handleCompleteTask}
            onOpenChange={setDrawerOpen}
            onPreviewPage={handleOpenLightboxAt}
            onPublishTask={handlePublishTask}
            onRemoveTask={handleRemoveTask}
          />
          <Lightbox
            index={lightboxIndex}
            items={MOCK_MANGA_PAGES}
            open={lightboxOpen}
            onIndexChange={setLightboxIndex}
            onOpenChange={setLightboxOpen}
          />
        </>
      }
      title={NAV_SECTION_MAP[activePath].title}
      uploadCapsuleSlot={
        <PlaygroundUploadCapsule
          mode={capsuleMode}
          progress={68}
          readyCount={Math.max(readyCount, 3)}
          onPress={() => setDrawerOpen(true)}
        />
      }
      onNavigate={handleNavigate}
    >
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-10 px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-surface px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <IconBadge icon={<SlidersHorizontal strokeWidth={1.75} />} size="sm" tone="accent" />
            <span className="text-sm font-medium text-foreground">门禁 2 视觉与动效样板台</span>
            <StatusBadge tone="neutral">离线 Mock</StatusBadge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <LayoutGroup id="playground-capsule-mode">
              <div
                aria-label="上传胶囊形态切换"
                className="inline-flex rounded-xl border border-border/80 bg-surface-secondary p-1"
                role="tablist"
              >
                {CAPSULE_MODES.map((item) => {
                  const Icon = item.icon;
                  const active = capsuleMode === item.mode;
                  return (
                    <button
                      key={item.mode}
                      aria-selected={active}
                      className={`relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        active ? 'text-foreground' : 'text-muted hover:text-foreground'
                      }`}
                      role="tab"
                      type="button"
                      onClick={() => setCapsuleMode(item.mode)}
                    >
                      {active ? (
                        <MotionIndicator
                          className="absolute inset-0 rounded-lg bg-surface shadow-xs"
                          layoutId="playground-capsule-mode-pill"
                        />
                      ) : null}
                      <span className="relative z-10 inline-flex items-center gap-1 tabular-nums">
                        <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        <span>{item.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
            <Button size="sm" variant="outline" onPress={() => setDrawerOpen(true)}>
              <PanelRightOpen aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              打开抽屉
            </Button>
          </div>
        </div>

        <PlaygroundWorksSection
          onJumpToStudio={() => handleNavigate('/tags')}
          onOpenUploadDrawer={() => setDrawerOpen(true)}
        />

        <PlaygroundWorkStudioSection
          onOpenUploadDrawer={() => setDrawerOpen(true)}
          onPreviewChapterPages={handleOpenLightboxAt}
        />

        <PlaygroundChartSection />

        <PlaygroundFeedbackStatesSection onOpenLightbox={() => handleOpenLightboxAt(0)} />
      </div>
    </AppShell>
  );
};

export const Route = createFileRoute('/dev-playground')({
  component: DevPlaygroundPage,
});
