import { toast } from '@heroui/react';
import { create } from 'zustand';

import { useAuthStore } from '@/features/auth/auth.store';
import type { PublishStatus } from '@moelian/contracts/common';

import { blobUrlRegistry } from './blob-url-registry';
import type { BlobUrlRegistry } from './blob-url-registry';
import { moveUploadItem } from './kernel/order';
import { summarizeUpload } from './kernel/summary';
import { MAX_IN_FLIGHT_PERCENT } from './kernel/transfer';
import type {
  ImportSource,
  PreparedImportChapter,
  UploadDrawerMode,
  UploadReplaceTarget,
  UploadTask,
  UploadWorkTarget,
} from './types';
import { buildUploadRecoveryKey, readUploadRecovery } from './upload-recovery';
import {
  createUploadRunner,
  isChaptersPreparedReady,
  isTaskBusyStatus,
  resolveChapterOutputFiles,
} from './upload-runner';
import type { PrepareTaskOptions, UploadRunner, UploadRunnerDeps } from './upload-runner';

type UploadCapsuleMode = 'idle' | 'active' | 'attention';

export interface UploadCapsuleSummary {
  readonly mode: UploadCapsuleMode;
  readonly focusTaskId: string | null;
  readonly activePhase: 'processing' | 'uploading' | null;
  readonly progressPercent: number;
  readonly doneCount: number;
  readonly totalCount: number;
  readonly queuedCount: number;
  readonly readyToPublishChapterCount: number;
  readonly failedTaskCount: number;
  readonly totalTaskCount: number;
}

export interface UploadCenterState {
  readonly tasks: Record<string, UploadTask>;
  readonly taskOrder: Array<string>;
  readonly activeTaskId: string | null;
  readonly drawerOpen: boolean;
  readonly drawerMode: UploadDrawerMode;

  readonly openBatchImport: (work: UploadWorkTarget) => string;
  readonly openChapterReplace: (work: UploadWorkTarget, target: UploadReplaceTarget) => string;
  readonly closeDrawer: () => void;
  readonly setDrawerOpen: (open: boolean) => void;
  readonly setDrawerMode: (mode: UploadDrawerMode) => void;
  readonly selectTask: (taskId: string) => void;
  readonly prepareTaskFiles: (
    taskId: string,
    sources: ReadonlyArray<ImportSource>,
    options?: PrepareTaskOptions,
  ) => Promise<Array<PreparedImportChapter> | undefined>;
  readonly retryTaskProcessing: (taskId: string, sourceName?: string) => Promise<void>;
  readonly replaceTaskSource: (
    taskId: string,
    chapterClientId: string,
    fileIndex: number | undefined,
    file: File,
    originalUpload?: boolean,
  ) => Promise<void>;
  readonly updateChapterTitle: (taskId: string, clientId: string, title: string) => void;
  readonly removeMangaPage: (taskId: string, clientId: string, pageIndex: number) => void;
  readonly removeChapterDraft: (taskId: string, clientId: string) => void;
  readonly reorderChapters: (taskId: string, from: number, to: number) => void;
  readonly reorderMangaPages: (taskId: string, clientId: string, from: number, to: number) => void;
  readonly startUpload: (taskId: string) => Promise<void>;
  readonly retryUploadFile: (taskId: string, clientId: string, fileIndex?: number) => Promise<void>;
  readonly cancelTask: (taskId: string) => void;
  readonly discardTask: (taskId: string) => Promise<boolean>;
  readonly dismissTask: (taskId: string) => void;
  readonly markChaptersPublished: (
    taskId: string,
    chapterIds: ReadonlyArray<number>,
    workStatus?: PublishStatus,
  ) => void;
  readonly updateCompletedChapterTitle: (taskId: string, chapterId: number, title: string) => void;
  readonly resetSession: () => void;
  readonly resetForTest: () => void;
}

export interface UploadCenterStoreOptions {
  readonly runnerDeps?: Omit<UploadRunnerDeps, 'adapter'>;
}

export interface UploadCenterStoreBundle {
  readonly store: ReturnType<typeof createUploadCenterZustandStore>;
  readonly runner: UploadRunner;
}

const createInitialTask = (
  work: UploadWorkTarget,
  replaceTarget: UploadReplaceTarget | null,
  currentOwnerId: number | undefined,
): UploadTask => {
  const recoveryKey = buildUploadRecoveryKey(work.workId, work.contentType, replaceTarget?.id);
  const { record, corrupted } = readUploadRecovery(recoveryKey, currentOwnerId);
  return {
    id: crypto.randomUUID(),
    work,
    mode: replaceTarget === null ? 'batch' : 'replace',
    replaceTarget,
    status: 'idle',
    phase:
      record !== null ? '检测到未完成的上传批次，请重新选择原文件继续或放弃恢复' : '等待选择文件',
    error: corrupted ? '本地恢复记录无法读取，可重新导入。' : '',
    progress: 0,
    total: 0,
    prepared: false,
    chapters: [],
    fileStates: {},
    recovery: record,
    ignoredCount: 0,
    createdAt: Date.now(),
  };
};

const createUploadCenterZustandStore = (
  getRunner: () => UploadRunner,
  registry: BlobUrlRegistry,
  getOwnerId: () => number | undefined,
) =>
  create<UploadCenterState>((set, get) => {
    const openOrReuseTask = (
      work: UploadWorkTarget,
      replaceTarget: UploadReplaceTarget | null,
    ): string => {
      const state = get();
      const targetMode = replaceTarget === null ? 'batch' : 'replace';
      const existingId = state.taskOrder.find((id) => {
        const candidate = state.tasks[id];
        return (
          candidate !== undefined &&
          candidate.status !== 'completed' &&
          candidate.work.workId === work.workId &&
          candidate.mode === targetMode &&
          candidate.replaceTarget?.id === replaceTarget?.id
        );
      });
      if (existingId !== undefined) {
        const existing = state.tasks[existingId];
        if (existing !== undefined) {
          set({
            tasks: {
              ...state.tasks,
              [existingId]: {
                ...existing,
                work,
                replaceTarget: replaceTarget ?? existing.replaceTarget,
              },
            },
            activeTaskId: existingId,
            drawerOpen: true,
          });
          return existingId;
        }
      }

      const task = createInitialTask(work, replaceTarget, getOwnerId());
      set({
        tasks: { ...state.tasks, [task.id]: task },
        taskOrder: [task.id, ...state.taskOrder],
        activeTaskId: task.id,
        drawerOpen: true,
      });
      return task.id;
    };

    const mutateEditableTask = (
      taskId: string,
      mutator: (task: UploadTask) => UploadTask | null,
    ): void => {
      const task = get().tasks[taskId];
      if (task === undefined || isTaskBusyStatus(task.status) || task.recovery !== null) {
        return;
      }
      const next = mutator(task);
      if (next === null) {
        return;
      }
      set((state) => ({
        tasks: { ...state.tasks, [taskId]: next },
      }));
    };

    const clearSessionRuntime = (): void => {
      getRunner().resetSession();
      set({
        tasks: {},
        taskOrder: [],
        activeTaskId: null,
        drawerOpen: false,
        drawerMode: 'standard',
      });
    };

    return {
      tasks: {},
      taskOrder: [],
      activeTaskId: null,
      drawerOpen: false,
      drawerMode: 'standard',

      openBatchImport: (work) => openOrReuseTask(work, null),

      openChapterReplace: (work, target) => openOrReuseTask(work, target),

      closeDrawer: () => set({ drawerOpen: false }),

      setDrawerOpen: (open) => set({ drawerOpen: open }),

      setDrawerMode: (mode) => set({ drawerMode: mode }),

      selectTask: (taskId) => {
        if (get().tasks[taskId] !== undefined) {
          set({ activeTaskId: taskId });
        }
      },

      prepareTaskFiles: (taskId, sources, options) => getRunner().prepare(taskId, sources, options),

      retryTaskProcessing: (taskId, sourceName) => getRunner().retryProcessing(taskId, sourceName),

      replaceTaskSource: (taskId, chapterClientId, fileIndex, file, originalUpload) =>
        getRunner().replaceSource(taskId, chapterClientId, fileIndex, file, originalUpload),

      updateChapterTitle: (taskId, clientId, title) => {
        mutateEditableTask(taskId, (task) => ({
          ...task,
          chapters: task.chapters.map((chapter) =>
            chapter.clientId === clientId ? { ...chapter, title } : chapter,
          ),
        }));
      },

      removeMangaPage: (taskId, clientId, pageIndex) => {
        mutateEditableTask(taskId, (task) => {
          const targetChapter = task.chapters.find((chapter) => chapter.clientId === clientId);
          const removedFile = targetChapter?.files[pageIndex];
          if (targetChapter === undefined || removedFile === undefined) {
            return null;
          }
          registry.revokeBlob(taskId, removedFile.blob);
          getRunner().removeSources(taskId, [removedFile.sourceName]);
          const nextChapters = task.chapters.map((chapter) => {
            if (chapter.clientId !== clientId) {
              return chapter;
            }
            const nextFiles = chapter.files.filter((_, index) => index !== pageIndex);
            return {
              ...chapter,
              files: nextFiles,
              pageCount: nextFiles.length,
            };
          });
          return {
            ...task,
            chapters: nextChapters,
            prepared: isChaptersPreparedReady(nextChapters),
          };
        });
      },

      removeChapterDraft: (taskId, clientId) => {
        mutateEditableTask(taskId, (task) => {
          const removedChapter = task.chapters.find((chapter) => chapter.clientId === clientId);
          if (removedChapter === undefined) {
            return null;
          }
          registry.revokeBlobs(
            taskId,
            removedChapter.files.map((file) => file.blob),
          );
          const removedSources = [
            removedChapter.sourceName,
            ...removedChapter.files.map((file) => file.sourceName),
          ].filter((name) => name.length > 0);
          getRunner().removeSources(taskId, removedSources);
          const nextChapters = task.chapters.filter((chapter) => chapter.clientId !== clientId);
          return {
            ...task,
            status: nextChapters.length === 0 ? 'idle' : task.status,
            chapters: nextChapters,
            prepared: isChaptersPreparedReady(nextChapters),
          };
        });
      },

      reorderChapters: (taskId, from, to) => {
        mutateEditableTask(taskId, (task) => {
          const nextChapters = moveUploadItem(task.chapters, from, to);
          if (nextChapters === task.chapters) {
            return null;
          }
          return {
            ...task,
            chapters: [...nextChapters],
          };
        });
      },

      reorderMangaPages: (taskId, clientId, from, to) => {
        mutateEditableTask(taskId, (task) => {
          const targetIndex = task.chapters.findIndex((chapter) => chapter.clientId === clientId);
          const targetChapter = task.chapters[targetIndex];
          if (targetChapter === undefined) {
            return null;
          }
          const nextFiles = moveUploadItem(targetChapter.files, from, to);
          if (nextFiles === targetChapter.files) {
            return null;
          }
          const nextChapters = [...task.chapters];
          nextChapters[targetIndex] = { ...targetChapter, files: [...nextFiles] };
          return { ...task, chapters: nextChapters };
        });
      },

      startUpload: (taskId) => getRunner().startUpload(taskId),

      retryUploadFile: (taskId, clientId, fileIndex) => {
        const task = get().tasks[taskId];
        const chapter = task?.chapters.find((item) => item.clientId === clientId);
        if (task === undefined || chapter === undefined) {
          return Promise.resolve();
        }
        if (
          fileIndex !== undefined &&
          (!Number.isInteger(fileIndex) || fileIndex < 0 || fileIndex >= chapter.files.length)
        ) {
          return Promise.resolve();
        }
        const fileName =
          fileIndex === undefined
            ? undefined
            : resolveChapterOutputFiles(chapter, task.work.contentType)[fileIndex]?.name;
        return getRunner().startUpload(taskId, {
          chapterClientId: clientId,
          fileName,
        });
      },

      cancelTask: (taskId) => {
        getRunner().cancelTask(taskId);
      },

      discardTask: (taskId) => getRunner().discardTask(taskId),

      dismissTask: (taskId) => {
        getRunner().cleanupTask(taskId);
        set((state) => {
          const nextTasks = { ...state.tasks };
          Reflect.deleteProperty(nextTasks, taskId);
          const nextOrder = state.taskOrder.filter((id) => id !== taskId);
          const nextActiveTaskId =
            state.activeTaskId === taskId ? (nextOrder[0] ?? null) : state.activeTaskId;
          return {
            tasks: nextTasks,
            taskOrder: nextOrder,
            activeTaskId: nextActiveTaskId,
          };
        });
      },

      markChaptersPublished: (taskId, chapterIds, workStatus) => {
        const publishedSet = new Set(chapterIds);
        set((state) => {
          const targetTask = state.tasks[taskId];
          if (targetTask === undefined) {
            return state;
          }
          const nextTasks: Record<string, UploadTask> = {};
          for (const [id, task] of Object.entries(state.tasks)) {
            let nextTask = task;
            if (workStatus !== undefined && task.work.workId === targetTask.work.workId) {
              nextTask = {
                ...nextTask,
                work: { ...nextTask.work, workStatus },
              };
            }
            if (id === taskId) {
              nextTask = {
                ...nextTask,
                chapters: nextTask.chapters.map((chapter) =>
                  chapter.chapterId !== undefined && publishedSet.has(chapter.chapterId)
                    ? { ...chapter, published: true }
                    : chapter,
                ),
              };
            }
            nextTasks[id] = nextTask;
          }
          return { tasks: nextTasks };
        });
      },

      updateCompletedChapterTitle: (taskId, chapterId, title) => {
        set((state) => {
          const task = state.tasks[taskId];
          if (task === undefined) {
            return state;
          }
          const nextChapters: Array<PreparedImportChapter> = [];
          for (const chapter of task.chapters) {
            nextChapters.push(chapter.chapterId === chapterId ? { ...chapter, title } : chapter);
          }
          return {
            tasks: {
              ...state.tasks,
              [taskId]: {
                ...task,
                chapters: nextChapters,
              },
            },
          };
        });
      },

      resetSession: clearSessionRuntime,
      resetForTest: clearSessionRuntime,
    };
  });

export const createUploadCenterStore = (
  options: UploadCenterStoreOptions = {},
): UploadCenterStoreBundle => {
  const registry = options.runnerDeps?.blobRegistry ?? blobUrlRegistry;
  const getOwnerId = options.runnerDeps?.getOwnerId ?? (() => useAuthStore.getState().admin?.id);
  const runnerSlot: { current?: UploadRunner } = {};

  const store = createUploadCenterZustandStore(
    () => {
      if (runnerSlot.current === undefined) {
        throw new Error('UploadRunner 尚未初始化');
      }
      return runnerSlot.current;
    },
    registry,
    getOwnerId,
  );

  const runner = createUploadRunner({
    ...options.runnerDeps,
    blobRegistry: registry,
    getOwnerId,
    adapter: {
      getTask: (taskId) => store.getState().tasks[taskId],
      updateTask: (taskId, updater) => {
        store.setState((state) => {
          const current = state.tasks[taskId];
          if (current === undefined) {
            return state;
          }
          return {
            tasks: {
              ...state.tasks,
              [taskId]: updater(current),
            },
          };
        });
      },
    },
  });
  runnerSlot.current = runner;

  return { store, runner };
};

const defaultBundle = createUploadCenterStore({
  runnerDeps: {
    onTaskCompleted: (task) => {
      const count = task.chapters.length;
      toast.success(
        task.mode === 'replace'
          ? `《${task.work.workTitle}》章节内容已更新`
          : `《${task.work.workTitle}》已入库 ${count} 话草稿，可随时发布`,
      );
    },
  },
});

export const useUploadCenterStore = defaultBundle.store;

export const selectHasActiveTransfer = (state: UploadCenterState): boolean =>
  state.taskOrder.some((id) => {
    const task = state.tasks[id];
    return task !== undefined && isTaskBusyStatus(task.status);
  });

export const selectCapsuleSummary = (state: UploadCenterState): UploadCapsuleSummary => {
  const orderedTasks = state.taskOrder
    .map((id) => state.tasks[id])
    .filter((task): task is UploadTask => task !== undefined);

  const uploadingTask = orderedTasks.find((task) => task.status === 'uploading');
  const processingTask = orderedTasks.find((task) => task.status === 'processing');
  const queuedTasks = orderedTasks.filter(
    (task) => task.status === 'queued-processing' || task.status === 'queued-upload',
  );
  const failedTasks = orderedTasks.filter(
    (task) => task.status === 'failed' || task.status === 'partial-failed',
  );

  let readyToPublishChapterCount = 0;
  let firstReadyTaskId: string | null = null;
  for (const task of orderedTasks) {
    if (task.status !== 'completed') {
      continue;
    }
    const unpublishedCount = task.chapters.filter(
      (chapter) => chapter.completed === true && chapter.published !== true,
    ).length;
    if (unpublishedCount > 0) {
      readyToPublishChapterCount += unpublishedCount;
      firstReadyTaskId ??= task.id;
    }
  }

  if (uploadingTask !== undefined) {
    const items = uploadingTask.chapters.flatMap((chapter) =>
      resolveChapterOutputFiles(chapter, uploadingTask.work.contentType).map((file) => {
        const status = uploadingTask.fileStates[`${chapter.clientId}:${file.name}`];
        return {
          size: file.size,
          state: status?.state,
          progress: status?.progress,
        };
      }),
    );
    const summary = summarizeUpload(items);
    return {
      mode: 'active',
      focusTaskId: uploadingTask.id,
      activePhase: 'uploading',
      progressPercent: summary.progress,
      doneCount: uploadingTask.progress,
      totalCount: uploadingTask.total,
      queuedCount: queuedTasks.length,
      readyToPublishChapterCount,
      failedTaskCount: failedTasks.length,
      totalTaskCount: orderedTasks.length,
    };
  }

  if (processingTask !== undefined) {
    const percent =
      processingTask.total > 0
        ? Math.min(
            MAX_IN_FLIGHT_PERCENT,
            Math.round((processingTask.progress / processingTask.total) * 100),
          )
        : 0;
    return {
      mode: 'active',
      focusTaskId: processingTask.id,
      activePhase: 'processing',
      progressPercent: percent,
      doneCount: processingTask.progress,
      totalCount: processingTask.total,
      queuedCount: queuedTasks.length,
      readyToPublishChapterCount,
      failedTaskCount: failedTasks.length,
      totalTaskCount: orderedTasks.length,
    };
  }

  const firstQueued = queuedTasks[0];
  if (firstQueued !== undefined) {
    return {
      mode: 'active',
      focusTaskId: firstQueued.id,
      activePhase: firstQueued.status === 'queued-upload' ? 'uploading' : 'processing',
      progressPercent: 0,
      doneCount: 0,
      totalCount: 0,
      queuedCount: queuedTasks.length,
      readyToPublishChapterCount,
      failedTaskCount: failedTasks.length,
      totalTaskCount: orderedTasks.length,
    };
  }

  if (failedTasks.length > 0 || readyToPublishChapterCount > 0) {
    return {
      mode: 'attention',
      focusTaskId: failedTasks[0]?.id ?? firstReadyTaskId,
      activePhase: null,
      progressPercent: 100,
      doneCount: 0,
      totalCount: 0,
      queuedCount: 0,
      readyToPublishChapterCount,
      failedTaskCount: failedTasks.length,
      totalTaskCount: orderedTasks.length,
    };
  }

  return {
    mode: 'idle',
    focusTaskId: state.activeTaskId,
    activePhase: null,
    progressPercent: 0,
    doneCount: 0,
    totalCount: 0,
    queuedCount: 0,
    readyToPublishChapterCount: 0,
    failedTaskCount: 0,
    totalTaskCount: orderedTasks.length,
  };
};
