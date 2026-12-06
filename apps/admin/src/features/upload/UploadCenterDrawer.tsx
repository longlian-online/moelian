import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { Button, Drawer, Input, SearchField } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  BookText,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Expand,
  Eye,
  GripVertical,
  Images,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import type { StatusBadgeTone } from '@/components/StatusBadge';
import { WorkCover } from '@/components/WorkCover';
import { CONTENT_TYPE_LABELS } from '@/features/works/work-display';
import { resolveSortableMove } from '@/lib/dnd';
import { MOTION_TWEEN } from '@/lib/motion';
import { orpc } from '@/lib/orpc';
import { cn } from '@/lib/tv';
import { confirm } from '@/stores/confirm.store';
import { ContentType } from '@moelian/contracts/common';

import { MAX_CHAPTER_TITLE_LENGTH } from './kernel/import';
import { summarizeUpload } from './kernel/summary';
import { MangaWorkbenchGrid } from './MangaWorkbenchGrid';
import { NovelDraftPreviewDialog } from './NovelDraftPreviewDialog';
import type { PreparedImportChapter, UploadTask, UploadTaskStatus } from './types';
import { useUploadCenterStore } from './upload-center.store';
import { isTaskBusyStatus, isTaskReadyToUpload, resolveChapterOutputFiles } from './upload-runner';
import { UploadCompletionBar } from './UploadCompletionBar';
import { UploadDropZone } from './UploadDropZone';

const TASK_STATUS_META: Readonly<
  Record<UploadTaskStatus, { readonly label: string; readonly tone: StatusBadgeTone }>
> = {
  idle: { label: '待选文件', tone: 'neutral' },
  'queued-processing': { label: '排队转码', tone: 'warning' },
  processing: { label: '转码中', tone: 'accent' },
  review: { label: '待核对上传', tone: 'accent' },
  'queued-upload': { label: '排队上传', tone: 'warning' },
  uploading: { label: '上传中', tone: 'accent' },
  'partial-failed': { label: '部分失败', tone: 'warning' },
  completed: { label: '已入库', tone: 'success' },
  failed: { label: '已中断', tone: 'danger' },
};

interface ChapterDraftCardProps {
  readonly task: UploadTask;
  readonly chapter: PreparedImportChapter;
  readonly index: number;
  readonly total: number;
  readonly isWorkbench: boolean;
  readonly isBusy: boolean;
  readonly hasRecovery: boolean;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly onExpandWorkbench: () => void;
  readonly onPreviewNovel: () => void;
  readonly onMoveChapter: (from: number, to: number) => void;
}

const ChapterDraftCard = ({
  task,
  chapter,
  index,
  total,
  isWorkbench,
  isBusy,
  hasRecovery,
  expanded,
  onToggleExpand,
  onExpandWorkbench,
  onPreviewNovel,
  onMoveChapter,
}: ChapterDraftCardProps) => {
  const updateChapterTitle = useUploadCenterStore((state) => state.updateChapterTitle);
  const removeChapterDraft = useUploadCenterStore((state) => state.removeChapterDraft);
  const removeMangaPage = useUploadCenterStore((state) => state.removeMangaPage);
  const reorderMangaPages = useUploadCenterStore((state) => state.reorderMangaPages);
  const replaceTaskSource = useUploadCenterStore((state) => state.replaceTaskSource);
  const retryTaskProcessing = useUploadCenterStore((state) => state.retryTaskProcessing);
  const retryUploadFile = useUploadCenterStore((state) => state.retryUploadFile);

  const novelReplaceRef = useRef<HTMLInputElement | null>(null);
  const isManga = task.work.contentType === ContentType.Manga;
  const isCompleted = chapter.completed === true;
  const isOrderLocked = isBusy || hasRecovery || isCompleted;
  const canMutateFiles = !isBusy && !isCompleted;
  const canDragChapter = !isOrderLocked && total > 1;

  const { ref, handleRef, isDragging } = useSortable({
    id: chapter.clientId,
    index,
    disabled: !canDragChapter,
  });

  const resolvedFiles = resolveChapterOutputFiles(chapter, task.work.contentType);
  const summary = summarizeUpload(
    resolvedFiles.map((file) => {
      const status = task.fileStates[`${chapter.clientId}:${file.name}`];
      return {
        size: file.size,
        state: status?.state,
        progress: status?.progress,
      };
    }),
  );

  const hasFileError = chapter.files.some(
    (file) => file.error !== undefined && file.error.length > 0,
  );
  const hasError =
    (chapter.error !== undefined && chapter.error.length > 0) ||
    (chapter.uploadError !== undefined && chapter.uploadError.length > 0) ||
    hasFileError;

  const handleNovelReplace = (event: ChangeEvent<HTMLInputElement>): void => {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (picked !== undefined) {
      void replaceTaskSource(task.id, chapter.clientId, undefined, picked);
    }
  };

  return (
    // 单章或锁定态不挂载可拖拽 ref，避免 @dnd-kit 在无把手时将整卡标为 aria-disabled。
    <div
      ref={canDragChapter ? ref : undefined}
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-background/60 p-3.5 transition-shadow',
        isDragging
          ? 'z-10 border-accent shadow-md ring-2 ring-accent/30'
          : hasError
            ? 'border-danger/45'
            : 'border-border/80',
      )}
      data-testid={`upload-chapter-card-${index + 1}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {canDragChapter ? (
          <button
            ref={handleRef}
            aria-label={`拖拽调整章节 ${chapter.title || index + 1} 顺序`}
            className="
              inline-flex size-7 shrink-0 cursor-grab items-center justify-center rounded-lg
              text-muted
              hover:bg-surface-secondary hover:text-foreground
              active:cursor-grabbing
            "
            type="button"
          >
            <GripVertical aria-hidden="true" className="size-4" strokeWidth={1.75} />
          </button>
        ) : null}

        <span
          className="
            shrink-0 rounded-md bg-surface-secondary px-1.5 py-0.5 text-xs font-medium text-muted
            tabular-nums
          "
        >
          #{index + 1}
        </span>

        <Input
          aria-label={`第 ${index + 1} 话章节标题`}
          className="h-8 min-w-35 flex-1 text-sm"
          disabled={isOrderLocked || task.replaceTarget !== null}
          maxLength={MAX_CHAPTER_TITLE_LENGTH}
          placeholder="请输入章节标题"
          value={chapter.title}
          variant="secondary"
          onChange={(event) => updateChapterTitle(task.id, chapter.clientId, event.target.value)}
        />

        <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted tabular-nums">
          {isManga ? (
            <span className="inline-flex items-center gap-1">
              <Images aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              {chapter.files.length} 页
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <BookText aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              {chapter.wordCount !== null && chapter.wordCount !== undefined
                ? `${chapter.wordCount.toLocaleString('zh-CN')} 字`
                : '待解析'}
            </span>
          )}

          {isCompleted ? (
            <StatusBadge tone="success">已入库</StatusBadge>
          ) : summary.state === 'Uploading' ? (
            <StatusBadge tone="accent">{summary.progress}%</StatusBadge>
          ) : hasError ? (
            <StatusBadge tone="danger">需处理</StatusBadge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {canDragChapter ? (
            <>
              <button
                aria-label={`上移第 ${index + 1} 话`}
                className="
                  inline-flex size-7 items-center justify-center rounded-lg text-muted
                  hover:bg-surface-secondary hover:text-foreground
                  disabled:opacity-35
                "
                disabled={index === 0}
                type="button"
                onClick={() => onMoveChapter(index, index - 1)}
              >
                <ArrowUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              </button>
              <button
                aria-label={`下移第 ${index + 1} 话`}
                className="
                  inline-flex size-7 items-center justify-center rounded-lg text-muted
                  hover:bg-surface-secondary hover:text-foreground
                  disabled:opacity-35
                "
                disabled={index >= total - 1}
                type="button"
                onClick={() => onMoveChapter(index, index + 1)}
              >
                <ArrowDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              </button>
            </>
          ) : null}

          {!isManga && chapter.files.length > 0 && !isCompleted ? (
            <Button size="sm" type="button" variant="secondary" onPress={onPreviewNovel}>
              <Eye aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              预览正文
            </Button>
          ) : null}

          {!isManga && canMutateFiles ? (
            <>
              <input
                ref={novelReplaceRef}
                accept=".docx"
                aria-label={`替换章节 ${chapter.title} 的 DOCX 文件`}
                className="hidden"
                type="file"
                onChange={handleNovelReplace}
              />
              <Button
                size="sm"
                type="button"
                variant="ghost"
                onPress={() => novelReplaceRef.current?.click()}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                替换文档
              </Button>
            </>
          ) : null}

          {isManga && chapter.files.length > 0 ? (
            <>
              {!isWorkbench ? (
                <Button size="sm" type="button" variant="ghost" onPress={onExpandWorkbench}>
                  <Expand aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  理图台
                </Button>
              ) : null}
              <Button
                aria-label={expanded ? '收起页面网格' : '展开页面网格'}
                isIconOnly
                size="sm"
                type="button"
                variant="ghost"
                onPress={onToggleExpand}
              >
                {expanded ? (
                  <ChevronUp aria-hidden="true" className="size-4" strokeWidth={1.75} />
                ) : (
                  <ChevronDown aria-hidden="true" className="size-4" strokeWidth={1.75} />
                )}
              </Button>
            </>
          ) : null}

          {!isOrderLocked ? (
            <Button
              aria-label={`移除草稿章节 ${chapter.title || index + 1}`}
              isIconOnly
              size="sm"
              type="button"
              variant="ghost"
              onPress={() => removeChapterDraft(task.id, chapter.clientId)}
            >
              <Trash2 aria-hidden="true" className="size-3.5 text-muted" strokeWidth={1.75} />
            </Button>
          ) : null}
        </div>
      </div>

      {summary.progress > 0 || summary.state === 'Uploading' ? (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-tertiary">
          <div
            className={cn(
              'h-full rounded-full transition-transform duration-state',
              isCompleted ? 'bg-success' : 'bg-accent',
            )}
            style={{
              transform: `scaleX(${isCompleted ? 1 : summary.progress / 100})`,
              transformOrigin: 'left',
            }}
          />
        </div>
      ) : null}

      {chapter.error !== undefined && chapter.error.length > 0 ? (
        <div
          className="
            flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/30
            bg-danger/10 px-3 py-2 text-xs text-danger
          "
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
            {chapter.error}
          </span>
          {canMutateFiles ? (
            <Button
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => void retryTaskProcessing(task.id, chapter.sourceName)}
            >
              <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              重试解析
            </Button>
          ) : null}
        </div>
      ) : null}

      {chapter.uploadError !== undefined && chapter.uploadError.length > 0 ? (
        <div
          className="
            flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40
            bg-warning/10 px-3 py-2 text-xs text-foreground
          "
        >
          <span>{chapter.uploadError}</span>
          {canMutateFiles ? (
            <Button
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => void retryUploadFile(task.id, chapter.clientId)}
            >
              <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              重试本章上传
            </Button>
          ) : null}
        </div>
      ) : null}

      {isManga && expanded && chapter.files.length > 0 ? (
        <MangaWorkbenchGrid
          canMutateFiles={canMutateFiles}
          chapter={chapter}
          fileStates={task.fileStates}
          isOrderLocked={isOrderLocked}
          isWorkbench={isWorkbench}
          onRemovePage={(pageIndex) => removeMangaPage(task.id, chapter.clientId, pageIndex)}
          onReorderPages={(from, to) => reorderMangaPages(task.id, chapter.clientId, from, to)}
          onReplacePage={(pageIndex, file, originalUpload) =>
            void replaceTaskSource(task.id, chapter.clientId, pageIndex, file, originalUpload)
          }
          onRetryProcessing={(sourceName) => void retryTaskProcessing(task.id, sourceName)}
          onRetryUpload={(pageIndex) => void retryUploadFile(task.id, chapter.clientId, pageIndex)}
        />
      ) : null}
    </div>
  );
};

interface UploadCenterDrawerBodyProps {
  readonly onClose: () => void;
}

const UploadCenterDrawerBody = ({ onClose }: UploadCenterDrawerBodyProps) => {
  const tasks = useUploadCenterStore((state) => state.tasks);
  const taskOrder = useUploadCenterStore((state) => state.taskOrder);
  const activeTaskId = useUploadCenterStore((state) => state.activeTaskId);
  const drawerMode = useUploadCenterStore((state) => state.drawerMode);
  const setDrawerMode = useUploadCenterStore((state) => state.setDrawerMode);
  const selectTask = useUploadCenterStore((state) => state.selectTask);
  const prepareTaskFiles = useUploadCenterStore((state) => state.prepareTaskFiles);
  const retryTaskProcessing = useUploadCenterStore((state) => state.retryTaskProcessing);
  const reorderChapters = useUploadCenterStore((state) => state.reorderChapters);
  const startUpload = useUploadCenterStore((state) => state.startUpload);
  const cancelTask = useUploadCenterStore((state) => state.cancelTask);
  const discardTask = useUploadCenterStore((state) => state.discardTask);
  const dismissTask = useUploadCenterStore((state) => state.dismissTask);

  const shouldReduceMotion = useReducedMotion() === true;
  const [expandedChapterMap, setExpandedChapterMap] = useState<Record<string, boolean>>({});
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [previewNovelTarget, setPreviewNovelTarget] = useState<{
    readonly taskId: string;
    readonly clientId: string;
  } | null>(null);

  const orderedTasks = taskOrder
    .map((id) => tasks[id])
    .filter((task): task is UploadTask => task !== undefined);
  const activeTask =
    (activeTaskId !== null ? tasks[activeTaskId] : undefined) ?? orderedTasks[0] ?? null;

  const isWorkbench = drawerMode === 'workbench';

  const previewChapter =
    previewNovelTarget !== null
      ? (tasks[previewNovelTarget.taskId]?.chapters.find(
          (chapter) => chapter.clientId === previewNovelTarget.clientId,
        ) ?? null)
      : null;

  const handleDiscardActive = async (): Promise<void> => {
    if (activeTask === null || isDiscarding) {
      return;
    }
    if (activeTask.chapters.length > 0 || activeTask.recovery !== null) {
      const agreed = await confirm({
        title: '放弃当前上传批次？',
        description: '将取消未完成的传输并释放章节标题预留，已成功入库的章节不受影响。确认继续吗？',
        confirmLabel: '放弃并清空',
        tone: 'danger',
      });
      if (!agreed) {
        return;
      }
    }
    setIsDiscarding(true);
    await discardTask(activeTask.id);
    setIsDiscarding(false);
  };

  const activeIsBusy = activeTask !== null && isTaskBusyStatus(activeTask.status);
  const activeCanUpload =
    activeTask !== null && !activeIsBusy && !isDiscarding && isTaskReadyToUpload(activeTask);
  const activeHasProcessingFailures =
    activeTask?.chapters.some(
      (chapter) =>
        (chapter.error !== undefined && chapter.error.length > 0) ||
        chapter.files.some((file) => file.error !== undefined && file.error.length > 0),
    ) ?? false;
  const activeHasRecovery = activeTask?.recovery !== null && activeTask !== null;
  const activeIsOrderLocked = activeIsBusy || activeHasRecovery;
  const showDropZone =
    activeTask !== null &&
    (activeTask.chapters.length === 0 ||
      activeHasRecovery ||
      (!activeTask.prepared && !activeIsBusy && !activeHasProcessingFailures));

  return (
    <>
      <Drawer.Dialog
        aria-label="全局上传中心"
        className="
          flex h-full max-w-none! flex-col rounded-none border-l border-border bg-surface p-0
          studio-dual-drawer
        "
        data-drawer-mode={drawerMode}
        data-testid="upload-center-drawer"
        style={{
          width: isWorkbench ? 'min(90vw, 1280px)' : 'min(100vw, 680px)',
        }}
      >
        <Drawer.Header
          className="
            flex flex-row items-center justify-between gap-3 border-b border-separator px-5 py-4
          "
        >
          <div className="flex min-w-0 items-center gap-3">
            <IconBadge icon={<CloudUpload strokeWidth={1.75} />} size="md" tone="accent" />
            <div className="min-w-0">
              <Drawer.Heading className="text-base font-semibold text-foreground">
                全局上传中心
              </Drawer.Heading>
              <p className="mt-0.5 text-xs text-muted">
                后台转码与直传，收起后可继续打理书库与来信
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => setDrawerMode(isWorkbench ? 'standard' : 'workbench')}
            >
              {isWorkbench ? (
                <>
                  <Minimize2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  收起为标准宽度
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

        {orderedTasks.length > 0 ? (
          <div
            aria-label="上传任务托盘"
            className="
              flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-separator
              bg-surface-secondary/45 px-4 py-2
            "
          >
            <AnimatePresence initial={false}>
              {orderedTasks.map((task) => {
                const isSelected = activeTask?.id === task.id;
                const meta = TASK_STATUS_META[task.status];
                const canDismiss =
                  task.status === 'completed' || (task.status === 'idle' && task.recovery === null);
                return (
                  <m.div
                    key={task.id}
                    animate={{ opacity: 1, y: 0 }}
                    className={cn(
                      `
                        inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1
                        text-xs transition-colors
                      `,
                      isSelected
                        ? 'border-accent/40 bg-surface font-medium text-foreground shadow-xs'
                        : `
                          border-border/70 bg-background/70 text-muted
                          hover:text-foreground
                        `,
                    )}
                    exit={{ opacity: 0, transition: MOTION_TWEEN.exit }}
                    initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                    transition={shouldReduceMotion ? MOTION_TWEEN.fade : MOTION_TWEEN.enter}
                  >
                    <button
                      className="
                        inline-flex max-w-45 items-center gap-1.5 text-left
                        focus-visible:outline-none
                      "
                      type="button"
                      onClick={() => selectTask(task.id)}
                    >
                      <BookOpen aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                      <span className="truncate">{task.work.workTitle}</span>
                      <StatusBadge size="sm" tone={meta.tone}>
                        {meta.label}
                      </StatusBadge>
                    </button>
                    {canDismiss ? (
                      <button
                        aria-label={`移除任务 ${task.work.workTitle}`}
                        className="
                          inline-flex size-4 items-center justify-center rounded-full text-muted
                          hover:bg-surface-secondary hover:text-foreground
                        "
                        type="button"
                        onClick={() => dismissTask(task.id)}
                      >
                        <X aria-hidden="true" className="size-3" strokeWidth={2} />
                      </button>
                    ) : null}
                  </m.div>
                );
              })}
            </AnimatePresence>
          </div>
        ) : null}

        <Drawer.Body className="flex studio-scrollbar min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          {activeTask === null ? (
            <UploadQuickWorkPicker />
          ) : (
            <>
              <div
                className="
                  flex flex-wrap items-center justify-between gap-2 rounded-xl border
                  border-separator bg-surface-secondary/50 px-3.5 py-2.5
                "
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-semibold text-foreground">
                    {activeTask.work.workTitle}
                  </span>
                  <StatusBadge tone="accent">
                    {CONTENT_TYPE_LABELS[activeTask.work.contentType]}
                  </StatusBadge>
                  <StatusBadge dot tone={TASK_STATUS_META[activeTask.status].tone}>
                    {TASK_STATUS_META[activeTask.status].label}
                  </StatusBadge>
                </div>
                {activeTask.status === 'idle' ? null : (
                  <span className="text-xs text-muted tabular-nums">
                    {activeTask.phase}
                    {activeIsBusy && activeTask.total > 0
                      ? `（${activeTask.progress}/${activeTask.total}）`
                      : ''}
                  </span>
                )}
              </div>

              {activeTask.error.length > 0 ? <FormAlertBanner message={activeTask.error} /> : null}

              {activeTask.status === 'completed' ? (
                <UploadCompletionBar key={activeTask.id} task={activeTask} />
              ) : (
                <>
                  {showDropZone ? (
                    <UploadDropZone
                      task={activeTask}
                      onDiscardRecovery={() => void handleDiscardActive()}
                      onSelectSources={(sources, ignoredCount) => {
                        void prepareTaskFiles(activeTask.id, sources, { ignoredCount });
                      }}
                    />
                  ) : null}

                  {activeTask.chapters.length > 0 ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-muted tabular-nums">
                          共 {activeTask.chapters.length} 话待上传草稿
                          {activeTask.work.contentType === ContentType.Manga
                            ? ` · 合计 ${activeTask.chapters.reduce((sum, chapter) => sum + chapter.files.length, 0)} 页`
                            : ''}
                        </span>

                        {activeHasProcessingFailures && !activeIsBusy ? (
                          <Button
                            size="sm"
                            type="button"
                            variant="secondary"
                            onPress={() => void retryTaskProcessing(activeTask.id)}
                          >
                            <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                            重试全部失败项
                          </Button>
                        ) : null}
                      </div>

                      <DragDropProvider
                        onDragEnd={(event) => {
                          if (activeIsOrderLocked) {
                            return;
                          }
                          const moved = resolveSortableMove(event);
                          if (moved !== null) {
                            reorderChapters(activeTask.id, moved.from, moved.to);
                          }
                        }}
                      >
                        <div className="flex flex-col gap-2.5">
                          {activeTask.chapters.map((chapter, index) => {
                            const defaultExpanded = isWorkbench || activeTask.chapters.length === 1;
                            const expanded =
                              expandedChapterMap[chapter.clientId] ?? defaultExpanded;
                            return (
                              <ChapterDraftCard
                                key={chapter.clientId}
                                chapter={chapter}
                                expanded={expanded}
                                hasRecovery={activeHasRecovery}
                                index={index}
                                isBusy={activeIsBusy}
                                isWorkbench={isWorkbench}
                                task={activeTask}
                                total={activeTask.chapters.length}
                                onExpandWorkbench={() => {
                                  setDrawerMode('workbench');
                                  setExpandedChapterMap((prev) => ({
                                    ...prev,
                                    [chapter.clientId]: true,
                                  }));
                                }}
                                onMoveChapter={(from, to) =>
                                  reorderChapters(activeTask.id, from, to)
                                }
                                onPreviewNovel={() =>
                                  setPreviewNovelTarget({
                                    taskId: activeTask.id,
                                    clientId: chapter.clientId,
                                  })
                                }
                                onToggleExpand={() =>
                                  setExpandedChapterMap((prev) => ({
                                    ...prev,
                                    [chapter.clientId]: !expanded,
                                  }))
                                }
                              />
                            );
                          })}
                        </div>
                      </DragDropProvider>
                    </div>
                  ) : null}
                </>
              )}
            </>
          )}
        </Drawer.Body>

        <Drawer.Footer
          className="
            flex flex-wrap items-center justify-between gap-2 border-t border-separator px-5 py-3.5
          "
        >
          <div className="flex items-center gap-2">
            {activeTask !== null && activeTask.status !== 'completed' ? (
              <>
                {activeIsBusy ? (
                  <Button
                    size="sm"
                    type="button"
                    variant="secondary"
                    onPress={() => cancelTask(activeTask.id)}
                  >
                    <Pause aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    暂停取消
                  </Button>
                ) : null}

                {activeTask.chapters.length > 0 || activeHasRecovery ? (
                  <Button
                    isDisabled={activeIsBusy || isDiscarding}
                    size="sm"
                    type="button"
                    variant="tertiary"
                    onPress={() => void handleDiscardActive()}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    放弃并清空
                  </Button>
                ) : null}
              </>
            ) : (
              <span className="text-xs text-muted">
                {isWorkbench ? '理图台宽幅视图' : '标准抽屉视图'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button size="sm" type="button" variant="secondary" onPress={onClose}>
              收起到胶囊
            </Button>

            {activeTask !== null && activeTask.status !== 'completed' ? (
              <Button
                isDisabled={!activeCanUpload}
                size="sm"
                type="button"
                variant="primary"
                onPress={() => void startUpload(activeTask.id)}
              >
                <Play aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                {activeTask.status === 'partial-failed' || activeHasRecovery
                  ? '继续上传'
                  : '开始上传'}
              </Button>
            ) : null}
          </div>
        </Drawer.Footer>
      </Drawer.Dialog>

      <NovelDraftPreviewDialog
        chapter={previewChapter}
        isOpen={previewNovelTarget !== null && previewChapter !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewNovelTarget(null);
          }
        }}
      />
    </>
  );
};

const QUICK_PICKER_LIMIT = 8;

const UploadQuickWorkPicker = () => {
  const [queryText, setQueryText] = useState('');
  const openBatchImport = useUploadCenterStore((state) => state.openBatchImport);
  const trimmed = queryText.trim();

  const worksQuery = useQuery(
    orpc.admin.works.list.queryOptions({
      input: {
        query: {
          page: 1,
          limit: QUICK_PICKER_LIMIT,
          q: trimmed.length > 0 ? trimmed : undefined,
        },
      },
    }),
  );

  const items = worksQuery.data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <EmptyState
        compact
        description="可直接下方选定目标作品开始批量传章，或在单作工作室与章节列表发起替换内容。"
        icon={<CloudUpload aria-hidden="true" className="size-5" strokeWidth={1.5} />}
        title="当前暂无上传任务"
      />

      <div
        className="
          flex flex-col gap-3 rounded-2xl border border-separator/80 bg-surface-secondary/35 p-4
        "
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground">快速选择作品开启传章</span>
          <SearchField
            aria-label="搜索目标作品"
            className="
              w-full
              sm:w-56
            "
            name="upload-quick-work-search"
            value={queryText}
            variant="secondary"
            onChange={setQueryText}
          >
            <SearchField.Group className="h-8 min-h-8">
              <SearchField.SearchIcon />
              <SearchField.Input className="text-xs" placeholder="搜索书名或作者…" />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>
        </div>

        {items.length > 0 ? (
          <div
            className="
              grid grid-cols-1 gap-2
              sm:grid-cols-2
            "
          >
            {items.map((work) => (
              <button
                key={work.id}
                className="
                  flex items-center gap-2.5 rounded-xl border border-border/70 bg-surface p-2
                  text-left transition-colors
                  hover:border-accent/45 hover:bg-accent-soft/25
                  focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                "
                type="button"
                onClick={() => {
                  openBatchImport({
                    workId: work.id,
                    workTitle: work.title,
                    contentType: work.contentType,
                    workStatus: work.status,
                  });
                }}
              >
                <WorkCover alt={work.title} size="xs" src={work.coverUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-foreground">{work.title}</p>
                  <p className="mt-0.5 truncate text-2xs text-muted">
                    {CONTENT_TYPE_LABELS[work.contentType]} · {work.publishedChapterCount}/
                    {work.totalChapterCount} 话
                  </p>
                </div>
              </button>
            ))}
          </div>
        ) : worksQuery.isPending ? null : (
          <p className="py-2 text-center text-xs text-muted">
            {trimmed.length > 0 ? '未找到匹配的作品' : '可前往「藏书室」选择作品发起上传'}
          </p>
        )}
      </div>
    </div>
  );
};

export const UploadCenterDrawer = () => {
  const drawerOpen = useUploadCenterStore((state) => state.drawerOpen);
  const setDrawerOpen = useUploadCenterStore((state) => state.setDrawerOpen);

  return (
    <Drawer.Backdrop isOpen={drawerOpen} variant="opaque" onOpenChange={setDrawerOpen}>
      <Drawer.Content placement="right">
        <UploadCenterDrawerBody onClose={() => setDrawerOpen(false)} />
      </Drawer.Content>
    </Drawer.Backdrop>
  );
};
