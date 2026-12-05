import type { QueryClient } from '@tanstack/react-query';

import { useAuthStore } from '@/features/auth/auth.store';
import { invalidateWorkChapterCaches } from '@/features/works/work-cache';
import { orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { ContentType } from '@moelian/contracts/common';

import { blobUrlRegistry } from './blob-url-registry';
import type { BlobUrlRegistry } from './blob-url-registry';
import { acceptsUploadFile } from './kernel/drop';
import {
  MAX_FILE_BYTES,
  MAX_INPUT_FILE_BYTES,
  naturalFileOrder,
  validateImportChapters,
} from './kernel/import';
import { uploadWithProgress } from './kernel/transfer';
import type {
  ImportSource,
  PreparedImportChapter,
  ProcessedImportFile,
  UploadFileStatus,
  UploadRecoveryRecord,
  UploadTask,
} from './types';
import { executeUploadJob } from './upload-batch-executor';
import type { QueuedUploadJob, UploadRunnerApi, UploadSelection } from './upload-batch-executor';
import {
  buildUploadRecoveryKey,
  clearUploadRecovery,
  writeUploadRecovery,
} from './upload-recovery';
import {
  executeProcessingJob,
  formatUploadErrorMessage,
  isChaptersPreparedReady,
  isTaskBusyStatus,
  isTaskReadyToUpload,
  resolveChapterOutputFiles,
  restoreChaptersByRecovery,
} from './upload-worker-driver';
import type { QueuedProcessingJob, UploadRunnerTaskAdapter } from './upload-worker-driver';

export {
  isChaptersPreparedReady,
  isTaskBusyStatus,
  isTaskReadyToUpload,
  resolveChapterOutputFiles,
} from './upload-worker-driver';
export type { UploadRunnerApi } from './upload-batch-executor';

const DEFAULT_RETRY_DELAY_MS = 500;

export interface UploadRunnerDeps {
  readonly adapter: UploadRunnerTaskAdapter;
  readonly api?: UploadRunnerApi;
  readonly queryClient?: QueryClient;
  readonly blobRegistry?: BlobUrlRegistry;
  readonly uploadFile?: typeof uploadWithProgress;
  readonly createWorker?: () => Worker;
  readonly getOwnerId?: () => number | undefined;
  readonly onChapterCompleted?: (workId: number) => void;
  readonly onTaskCompleted?: (task: UploadTask) => void;
  readonly now?: () => number;
  readonly retryDelayMs?: number;
}

export interface PrepareTaskOptions {
  readonly restore?: boolean;
  readonly preserveList?: boolean;
  readonly originalSources?: ReadonlyArray<string>;
  readonly ignoredCount?: number;
}

interface CancelTaskOptions {
  readonly skipStateUpdate?: boolean;
}

export interface UploadRunner {
  readonly prepare: (
    taskId: string,
    selected: ReadonlyArray<ImportSource>,
    options?: PrepareTaskOptions,
  ) => Promise<Array<PreparedImportChapter> | undefined>;
  readonly retryProcessing: (taskId: string, sourceName?: string) => Promise<void>;
  readonly replaceSource: (
    taskId: string,
    chapterClientId: string,
    fileIndex: number | undefined,
    file: File,
    originalUpload?: boolean,
  ) => Promise<void>;
  readonly startUpload: (taskId: string, selection?: UploadSelection) => Promise<void>;
  readonly cancelTask: (taskId: string, options?: CancelTaskOptions) => void;
  readonly discardTask: (taskId: string) => Promise<boolean>;
  readonly removeSources: (taskId: string, sourceNames: ReadonlyArray<string>) => void;
  readonly cleanupTask: (taskId: string) => void;
  readonly resetSession: () => void;
  readonly getSourcesForTest: (taskId: string) => ReadonlyArray<ImportSource>;
}

const createDefaultApi = (): UploadRunnerApi => ({
  createBatch: (body, signal) => orpcClient.admin.uploadBatches.create({ body }, { signal }),
  getBatch: (id, chapter, signal) =>
    orpcClient.admin.uploadBatches.get(
      { params: { id }, query: chapter !== undefined ? { chapter } : {} },
      { signal },
    ),
  completeChapter: (id, clientId, signal) =>
    orpcClient.admin.uploadBatches.completeChapter({ params: { id, clientId } }, { signal }),
  cancelBatch: (body, signal) => orpcClient.admin.uploadBatches.cancel({ body }, { signal }),
});

const createDefaultWorker = (): Worker =>
  new Worker(new URL('../../workers/chapter-upload.worker.ts', import.meta.url), {
    type: 'module',
  });

const getRecoveryKeyForTask = (task: UploadTask): string =>
  buildUploadRecoveryKey(task.work.workId, task.work.contentType, task.replaceTarget?.id);

const collectChapterSourceNames = (chapter: PreparedImportChapter): Array<string> =>
  [chapter.sourceName, ...chapter.files.map((file) => file.sourceName)].filter(
    (name) => name.length > 0,
  );

export const createUploadRunner = (deps: UploadRunnerDeps): UploadRunner => {
  const api = deps.api ?? createDefaultApi();
  const activeQueryClient = deps.queryClient ?? queryClient;
  const registry = deps.blobRegistry ?? blobUrlRegistry;
  const uploadFile = deps.uploadFile ?? uploadWithProgress;
  const createWorker = deps.createWorker ?? createDefaultWorker;
  const getOwnerId = deps.getOwnerId ?? (() => useAuthStore.getState().admin?.id);
  const now = deps.now ?? (() => Date.now());
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const notifyChapterCompleted =
    deps.onChapterCompleted ??
    ((workId: number) => invalidateWorkChapterCaches(activeQueryClient, workId));

  const sourcesByTask = new Map<string, Array<ImportSource>>();
  const operationSeqByTask = new Map<string, number>();

  const processingQueue: Array<QueuedProcessingJob> = [];
  let activeProcessingTaskId: string | null = null;
  let activeWorker: Worker | null = null;
  let activeProcessingCancel: (() => void) | null = null;
  let activeProcessingPreserveList = false;

  const uploadQueue: Array<QueuedUploadJob> = [];
  let activeUploadTaskId: string | null = null;
  let activeUploadController: AbortController | null = null;

  const getOperationSeq = (taskId: string): number => operationSeqByTask.get(taskId) ?? 0;

  const bumpOperationSeq = (taskId: string): number => {
    const next = getOperationSeq(taskId) + 1;
    operationSeqByTask.set(taskId, next);
    return next;
  };

  const isOperationCurrent = (taskId: string, operationId: number): boolean =>
    getOperationSeq(taskId) === operationId && deps.adapter.getTask(taskId) !== undefined;

  const persistRecovery = (task: UploadTask, record: UploadRecoveryRecord): void => {
    writeUploadRecovery(getRecoveryKeyForTask(task), record);
    deps.adapter.updateTask(task.id, (current) => ({ ...current, recovery: record }));
  };

  const clearTaskRecovery = (taskId: string): void => {
    const task = deps.adapter.getTask(taskId);
    if (task !== undefined) {
      clearUploadRecovery(getRecoveryKeyForTask(task));
      deps.adapter.updateTask(taskId, (current) => ({ ...current, recovery: null }));
    }
  };

  const removeSources = (taskId: string, sourceNames: ReadonlyArray<string>): void => {
    const existing = sourcesByTask.get(taskId);
    if (existing === undefined || sourceNames.length === 0) {
      return;
    }
    const removedSet = new Set(sourceNames);
    sourcesByTask.set(
      taskId,
      existing.filter((source) => !removedSet.has(source.name)),
    );
  };

  const releaseChapterBlobs = (taskId: string, chapterClientId: string): void => {
    const task = deps.adapter.getTask(taskId);
    if (task === undefined) {
      return;
    }
    const targetChapter = task.chapters.find((chapter) => chapter.clientId === chapterClientId);
    if (targetChapter !== undefined) {
      registry.revokeBlobs(
        taskId,
        targetChapter.files.map((file) => file.blob),
      );
      removeSources(taskId, collectChapterSourceNames(targetChapter));
    }
    deps.adapter.updateTask(taskId, (current) => ({
      ...current,
      chapters: current.chapters.map((chapter) =>
        chapter.clientId === chapterClientId
          ? {
              ...chapter,
              files: chapter.files.map((file) => ({ ...file, blob: null, previewUrl: null })),
            }
          : chapter,
      ),
    }));
  };

  const pumpProcessingQueue = (): void => {
    if (activeProcessingTaskId !== null) {
      return;
    }
    while (processingQueue.length > 0) {
      const nextJob = processingQueue.shift();
      if (nextJob === undefined) {
        return;
      }
      if (!isOperationCurrent(nextJob.taskId, nextJob.operationId)) {
        nextJob.resolve(undefined);
      } else {
        void executeProcessingJob(nextJob, workerDriverContext);
        return;
      }
    }
  };

  const workerDriverContext = {
    adapter: deps.adapter,
    registry,
    createWorker,
    isOperationCurrent,
    bindActiveWorker: (
      taskId: string,
      worker: Worker,
      preserveList: boolean,
      onCancel: () => void,
    ) => {
      activeProcessingTaskId = taskId;
      activeWorker = worker;
      activeProcessingPreserveList = preserveList;
      activeProcessingCancel = onCancel;
    },
    isActiveWorker: (worker: Worker) => activeWorker === worker,
    releaseActiveWorker: (worker: Worker) => {
      if (activeWorker !== worker) {
        return;
      }
      worker.terminate();
      activeWorker = null;
      activeProcessingTaskId = null;
      activeProcessingCancel = null;
      activeProcessingPreserveList = false;
    },
    pumpProcessingQueue,
  };

  const pumpUploadQueue = (): void => {
    if (activeUploadTaskId !== null) {
      return;
    }
    while (uploadQueue.length > 0) {
      const nextJob = uploadQueue.shift();
      if (nextJob === undefined) {
        return;
      }
      if (!isOperationCurrent(nextJob.taskId, nextJob.operationId)) {
        nextJob.resolve();
      } else {
        void executeUploadJob(nextJob, batchExecutorContext);
        return;
      }
    }
  };

  const batchExecutorContext = {
    adapter: deps.adapter,
    api,
    registry,
    uploadFile,
    now,
    retryDelayMs,
    getOwnerId,
    isOperationCurrent,
    persistRecovery,
    clearTaskRecovery,
    releaseChapterBlobs,
    clearTaskSources: (taskId: string) => {
      sourcesByTask.delete(taskId);
    },
    notifyChapterCompleted,
    onTaskCompleted: deps.onTaskCompleted,
    bindActiveUpload: (taskId: string, controller: AbortController) => {
      activeUploadTaskId = taskId;
      activeUploadController = controller;
    },
    releaseActiveUpload: (controller: AbortController): boolean => {
      if (activeUploadController !== controller) {
        return false;
      }
      activeUploadController = null;
      activeUploadTaskId = null;
      return true;
    },
    pumpUploadQueue,
  };

  const enqueuePrepare = (
    taskId: string,
    selected: ReadonlyArray<ImportSource>,
    options: PrepareTaskOptions = {},
  ): Promise<Array<PreparedImportChapter> | undefined> => {
    const task = deps.adapter.getTask(taskId);
    if (task === undefined) {
      return Promise.resolve(undefined);
    }
    const {
      restore = true,
      preserveList = false,
      originalSources = [],
      ignoredCount = 0,
    } = options;

    if (!preserveList && isTaskBusyStatus(task.status)) {
      return Promise.resolve(undefined);
    }
    if (
      task.replaceTarget !== null &&
      task.work.contentType === ContentType.Novel &&
      selected.length !== 1
    ) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: '替换已有小说章节时请选择一个DOCX',
      }));
      return Promise.resolve(undefined);
    }
    if (selected.length === 0) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: '请选择文件',
      }));
      return Promise.resolve(undefined);
    }
    if (new Set(selected.map((source) => source.name)).size !== selected.length) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: '选择的文件存在重名，请使用文件夹或移除重复文件',
      }));
      return Promise.resolve(undefined);
    }
    if (selected.some((source) => source.file.size > MAX_INPUT_FILE_BYTES)) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: '单个输入文件不能超过512MB，请拆分章节',
      }));
      return Promise.resolve(undefined);
    }

    const sortedSources = selected.toSorted((a, b) => naturalFileOrder(a.name, b.name));
    if (!preserveList) {
      registry.revokeTask(taskId);
      sourcesByTask.set(taskId, sortedSources);
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        ignoredCount,
      }));
    }

    const operationId = bumpOperationSeq(taskId);
    return new Promise<Array<PreparedImportChapter> | undefined>((resolve) => {
      const job: QueuedProcessingJob = {
        taskId,
        operationId,
        selected: sortedSources,
        restore,
        preserveList,
        originalSources: [...originalSources],
        resolve,
      };
      if (activeProcessingTaskId !== null) {
        deps.adapter.updateTask(taskId, (current) => ({
          ...current,
          status: 'queued-processing',
          error: '',
          phase: '排队等待转码处理…',
        }));
        processingQueue.push(job);
      } else {
        void executeProcessingJob(job, workerDriverContext);
      }
    });
  };

  const finalizeRetryMerge = (
    taskId: string,
    mergedChapters: Array<PreparedImportChapter>,
  ): void => {
    const task = deps.adapter.getTask(taskId);
    if (task === undefined) {
      return;
    }
    if (!isChaptersPreparedReady(mergedChapters)) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        status: 'partial-failed',
        prepared: false,
        chapters: mergedChapters,
        phase: '部分文件处理失败，请重试失败项',
      }));
      return;
    }

    if (task.recovery !== null) {
      try {
        const restored = restoreChaptersByRecovery(mergedChapters, task.recovery);
        deps.adapter.updateTask(taskId, (current) => ({
          ...current,
          status: 'review',
          prepared: true,
          chapters: restored,
          error: '',
          phase: '处理完成，请检查标题和顺序后上传',
        }));
      } catch (error) {
        deps.adapter.updateTask(taskId, (current) => ({
          ...current,
          status: 'failed',
          prepared: false,
          chapters: mergedChapters,
          error: formatUploadErrorMessage(error),
        }));
      }
      return;
    }

    deps.adapter.updateTask(taskId, (current) => ({
      ...current,
      status: 'review',
      prepared: true,
      chapters: mergedChapters,
      error: '',
      phase: '处理完成，请检查标题和顺序后上传',
    }));
  };

  const retryProcessing = async (taskId: string, sourceName?: string): Promise<void> => {
    const task = deps.adapter.getTask(taskId);
    if (task === undefined || isTaskBusyStatus(task.status)) {
      return;
    }
    const existingSources = sourcesByTask.get(taskId) ?? [];
    const expectedOperation = getOperationSeq(taskId) + 1;

    if (task.work.contentType === ContentType.Novel) {
      const failedNames = new Set(
        task.chapters
          .filter(
            (chapter) =>
              chapter.error !== undefined &&
              chapter.error.length > 0 &&
              (sourceName === undefined || chapter.sourceName === sourceName),
          )
          .map((chapter) => chapter.sourceName),
      );
      if (failedNames.size === 0) {
        return;
      }
      const originalChapters = [...task.chapters];
      const outputs = await enqueuePrepare(
        taskId,
        existingSources.filter((source) => failedNames.has(source.name)),
        { restore: false, preserveList: true },
      );
      if (!isOperationCurrent(taskId, expectedOperation)) {
        return;
      }

      const mergedChapters: Array<PreparedImportChapter> = [];
      for (const chapter of originalChapters) {
        if (!failedNames.has(chapter.sourceName)) {
          mergedChapters.push(chapter);
          continue;
        }
        const replaced = outputs?.find((result) => result.sourceName === chapter.sourceName);
        mergedChapters.push(
          replaced === undefined
            ? chapter
            : { ...replaced, title: chapter.title, clientId: chapter.clientId },
        );
      }
      sourcesByTask.set(taskId, existingSources);
      finalizeRetryMerge(taskId, mergedChapters);
      return;
    }

    const failedFiles = task.chapters
      .flatMap((chapter) => chapter.files)
      .filter(
        (file) =>
          file.error !== undefined &&
          file.error.length > 0 &&
          (sourceName === undefined || file.sourceName === sourceName),
      );
    if (failedFiles.length === 0) {
      return;
    }

    const retrySources: Array<ImportSource> = failedFiles.map((file) => {
      const existing = existingSources.find((source) => source.name === file.sourceName);
      if (existing !== undefined) {
        return existing;
      }
      const baseName = file.sourceName.split('/').pop();
      const blob = file.blob ?? new Blob();
      return {
        name: file.sourceName,
        file: new File(
          [blob],
          baseName !== undefined && baseName.length > 0 ? baseName : file.sourceName,
          { type: blob.type },
        ),
      };
    });

    const processed = await enqueuePrepare(taskId, retrySources, {
      restore: false,
      preserveList: true,
      originalSources: failedFiles
        .filter((file) => file.original === true)
        .map((file) => file.sourceName),
    });
    if (!isOperationCurrent(taskId, expectedOperation)) {
      return;
    }

    const outputs = processed?.[0]?.files ?? [];
    const currentTask = deps.adapter.getTask(taskId);
    if (currentTask === undefined) {
      return;
    }
    const mergedChapters: Array<PreparedImportChapter> = [];
    for (const chapter of currentTask.chapters) {
      const nextFiles: Array<ProcessedImportFile> = [];
      for (const file of chapter.files) {
        if (file.error === undefined || file.error.length === 0) {
          nextFiles.push(file);
          continue;
        }
        const nextFile = outputs.find((candidate) => candidate.sourceName === file.sourceName);
        if (nextFile !== undefined && nextFile.blob !== file.blob) {
          registry.revokeBlob(taskId, file.blob);
        }
        nextFiles.push(nextFile ?? file);
      }
      mergedChapters.push({ ...chapter, files: nextFiles });
    }
    sourcesByTask.set(taskId, existingSources);
    finalizeRetryMerge(taskId, mergedChapters);
  };

  const replaceSource = async (
    taskId: string,
    chapterClientId: string,
    fileIndex: number | undefined,
    file: File,
    originalUpload = false,
  ): Promise<void> => {
    const task = deps.adapter.getTask(taskId);
    if (task === undefined || isTaskBusyStatus(task.status)) {
      return;
    }
    const targetChapter = task.chapters.find((chapter) => chapter.clientId === chapterClientId);
    if (targetChapter === undefined || targetChapter.completed === true) {
      return;
    }
    const maxBytes = originalUpload ? MAX_FILE_BYTES : MAX_INPUT_FILE_BYTES;
    if (file.size > maxBytes) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: originalUpload ? '原图不能超过50MB' : '单个输入文件不能超过512MB',
      }));
      return;
    }
    if (!acceptsUploadFile(file.name, task.work.contentType)) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: '请选择支持的图片或DOCX文件',
      }));
      return;
    }

    const oldMangaFile =
      task.work.contentType === ContentType.Manga && fileIndex !== undefined
        ? targetChapter.files[fileIndex]
        : undefined;
    const oldName =
      task.work.contentType === ContentType.Manga
        ? oldMangaFile?.sourceName
        : targetChapter.sourceName;
    if (oldName === undefined) {
      return;
    }

    const parent = oldName.includes('/') ? oldName.slice(0, oldName.lastIndexOf('/') + 1) : '';
    const nextName = `${parent}${file.name}`;
    const originalSources = sourcesByTask.get(taskId) ?? [];
    if (originalSources.some((source) => source.name === nextName && source.name !== oldName)) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: '替换文件与现有文件重名，请先修改文件名',
      }));
      return;
    }

    let originalChapters = task.chapters.map((chapter) => ({ ...chapter }));
    const oldFileStates = { ...task.fileStates };
    const savedRecovery = task.recovery;
    const replaceStartOp = getOperationSeq(taskId);
    deps.adapter.updateTask(taskId, (current) => ({ ...current, error: '' }));

    if (savedRecovery !== null) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        status: 'processing',
        phase: '正在取消旧上传批次…',
      }));
      let cancelError: unknown = null;
      try {
        if (savedRecovery.batchId !== null) {
          const remote = await api.getBatch(savedRecovery.batchId);
          if (
            remote.chapters.some(
              (entry) => entry.clientId === targetChapter.clientId && entry.chapterId !== null,
            )
          ) {
            throw new Error('该章节已确认成功，请从章节列表替换内容');
          }
          originalChapters = originalChapters.map((localChapter) => {
            const matched = remote.chapters.find(
              (entry) => entry.clientId === localChapter.clientId,
            );
            if (matched !== undefined && matched.chapterId !== null) {
              registry.revokeBlobs(
                taskId,
                localChapter.files.map((item) => item.blob),
              );
              removeSources(taskId, collectChapterSourceNames(localChapter));
              return {
                ...localChapter,
                completed: true,
                chapterId: matched.chapterId,
                files: localChapter.files.map((item) => ({
                  ...item,
                  blob: null,
                  previewUrl: null,
                })),
              };
            }
            return localChapter;
          });
        }
        await api.cancelBatch({
          workId: task.work.workId,
          requestId: savedRecovery.requestId,
        });
      } catch (error) {
        cancelError = error;
      }

      if (!isOperationCurrent(taskId, replaceStartOp)) {
        return;
      }
      if (cancelError !== null) {
        deps.adapter.updateTask(taskId, (current) => ({
          ...current,
          status: 'partial-failed',
          error: formatUploadErrorMessage(cancelError),
        }));
        return;
      }
      clearTaskRecovery(taskId);
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        status: 'review',
        chapters: originalChapters,
      }));
    }

    // 替换开始即刻释放旧预览 URL 并同步置空 previewUrl，避免等待期间内存滞留或渲染读到失效 URL。
    let clearedActivePreview = false;
    if (task.work.contentType === ContentType.Manga) {
      registry.revokeBlob(taskId, oldMangaFile?.blob);
      if (oldMangaFile?.previewUrl !== undefined && oldMangaFile.previewUrl !== null) {
        clearedActivePreview = true;
        originalChapters = originalChapters.map((chapter) =>
          chapter.clientId === chapterClientId
            ? {
                ...chapter,
                files: chapter.files.map((item, offset) =>
                  offset === fileIndex ? { ...item, previewUrl: null } : item,
                ),
              }
            : chapter,
        );
      }
    } else {
      registry.revokeBlobs(
        taskId,
        targetChapter.files.map((item) => item.blob),
      );
      if (
        targetChapter.files.some(
          (item) => item.previewUrl !== undefined && item.previewUrl !== null,
        )
      ) {
        clearedActivePreview = true;
        originalChapters = originalChapters.map((chapter) =>
          chapter.clientId === chapterClientId
            ? {
                ...chapter,
                files: chapter.files.map((item) => ({ ...item, previewUrl: null })),
              }
            : chapter,
        );
      }
    }
    if (clearedActivePreview) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        chapters: originalChapters,
      }));
    }

    const expectedOperation = getOperationSeq(taskId) + 1;
    const processed = await enqueuePrepare(taskId, [{ name: nextName, file }], {
      restore: false,
      preserveList: true,
      originalSources:
        originalUpload && task.work.contentType === ContentType.Manga ? [nextName] : [],
    });
    if (!isOperationCurrent(taskId, expectedOperation)) {
      return;
    }

    const latestTask = deps.adapter.getTask(taskId);
    if (latestTask === undefined) {
      return;
    }

    const output = processed?.[0];
    const nextChapters = originalChapters.map((chapter) => {
      if (chapter.clientId !== chapterClientId) {
        return chapter;
      }
      if (task.work.contentType === ContentType.Manga) {
        const replacement = output?.files[0];
        return {
          ...chapter,
          uploadError: undefined,
          files: chapter.files.map((oldFile, offset) =>
            offset === fileIndex
              ? (replacement ?? {
                  ...oldFile,
                  previewUrl: null,
                  error: latestTask.error || '替换文件处理失败，请重新选择',
                })
              : oldFile,
          ),
        };
      }
      return {
        ...(output ?? {
          ...chapter,
          files: chapter.files.map((item) => ({ ...item, previewUrl: null })),
        }),
        title: chapter.title,
        clientId: chapter.clientId,
        uploadError: undefined,
        error:
          output?.error !== undefined && output.error.length > 0
            ? output.error
            : output !== undefined
              ? undefined
              : latestTask.error.length > 0
                ? latestTask.error
                : '替换文档处理失败，请重新选择',
      };
    });

    const updatedSources = originalSources.map((source) =>
      source.name === oldName ? { name: nextName, file } : source,
    );
    if (!originalSources.some((source) => source.name === oldName)) {
      updatedSources.push({ name: nextName, file });
    }
    sourcesByTask.set(taskId, updatedSources);

    // 旧批次临时签名对应旧清单，仅保留已转正章节的文件状态。
    const nextFileStates: Record<string, UploadFileStatus> = {};
    for (const completedChapter of originalChapters.filter((entry) => entry.completed === true)) {
      for (const [key, state] of Object.entries(oldFileStates)) {
        if (key.startsWith(`${completedChapter.clientId}:`)) {
          nextFileStates[key] = state;
        }
      }
    }

    const ready = isChaptersPreparedReady(nextChapters);
    deps.adapter.updateTask(taskId, (current) => ({
      ...current,
      status: ready ? 'review' : 'partial-failed',
      prepared: ready,
      chapters: nextChapters,
      fileStates: nextFileStates,
      phase: ready ? '文件已替换，请检查后确认上传' : '部分文件处理失败，请重新选择文件',
    }));
  };

  const startUpload = (taskId: string, selection?: UploadSelection): Promise<void> => {
    const task = deps.adapter.getTask(taskId);
    if (task === undefined || isTaskBusyStatus(task.status) || !isTaskReadyToUpload(task)) {
      return Promise.resolve();
    }

    try {
      validateImportChapters(
        task.chapters.map((chapter) => ({
          title: chapter.title,
          files: resolveChapterOutputFiles(chapter, task.work.contentType).map((file) => ({
            name: file.name,
            size: file.size,
          })),
        })),
      );
    } catch (error) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        error: formatUploadErrorMessage(error),
      }));
      return Promise.resolve();
    }

    const operationId = bumpOperationSeq(taskId);
    return new Promise<void>((resolve) => {
      const job: QueuedUploadJob = {
        taskId,
        operationId,
        selection,
        resolve,
      };
      if (activeUploadTaskId !== null) {
        deps.adapter.updateTask(taskId, (current) => ({
          ...current,
          status: 'queued-upload',
          error: '',
          phase: '排队等待上传…',
        }));
        uploadQueue.push(job);
      } else {
        void executeUploadJob(job, batchExecutorContext);
      }
    });
  };

  const cancelTask = (taskId: string, options: CancelTaskOptions = {}): void => {
    bumpOperationSeq(taskId);

    let cancelledInitialPrepare = false;

    for (let index = processingQueue.length - 1; index >= 0; index -= 1) {
      const queued = processingQueue[index];
      if (queued?.taskId === taskId) {
        if (!queued.preserveList) {
          cancelledInitialPrepare = true;
        }
        processingQueue.splice(index, 1);
        queued.resolve(undefined);
      }
    }

    for (let index = uploadQueue.length - 1; index >= 0; index -= 1) {
      const queued = uploadQueue[index];
      if (queued?.taskId === taskId) {
        uploadQueue.splice(index, 1);
        queued.resolve();
      }
    }

    if (activeProcessingTaskId === taskId) {
      if (!activeProcessingPreserveList) {
        cancelledInitialPrepare = true;
      }
      const onCancel = activeProcessingCancel;
      activeWorker?.terminate();
      activeWorker = null;
      activeProcessingTaskId = null;
      activeProcessingCancel = null;
      activeProcessingPreserveList = false;
      onCancel?.();
      pumpProcessingQueue();
    }

    if (activeUploadTaskId === taskId) {
      const controller = activeUploadController;
      activeUploadController = null;
      activeUploadTaskId = null;
      controller?.abort();
      pumpUploadQueue();
    }

    if (options.skipStateUpdate === true) {
      return;
    }

    const snapshot = deps.adapter.getTask(taskId);
    const hasCompletedChapter =
      snapshot?.chapters.some((chapter) => chapter.completed === true) ?? false;
    const hasProcessingError =
      snapshot?.chapters.some(
        (chapter) =>
          (chapter.error !== undefined && chapter.error.length > 0) ||
          chapter.files.some((file) => file.error !== undefined && file.error.length > 0),
      ) ?? false;
    const resetUnpreparedDraft =
      snapshot !== undefined &&
      !snapshot.prepared &&
      !hasCompletedChapter &&
      !hasProcessingError &&
      (cancelledInitialPrepare || snapshot.status === 'processing');

    if (resetUnpreparedDraft) {
      registry.revokeTask(taskId);
      sourcesByTask.delete(taskId);
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        status: 'idle',
        phase: '已取消转码，请重新选择文件',
        progress: 0,
        total: 0,
        prepared: false,
        chapters: [],
        fileStates: {},
      }));
      return;
    }

    deps.adapter.updateTask(taskId, (current) => {
      const nextFileStates: Record<string, UploadFileStatus> = {};
      for (const [key, state] of Object.entries(current.fileStates)) {
        nextFileStates[key] =
          state.state === 'Uploading' ? { ...state, state: 'Pending', progress: 0 } : state;
      }
      return {
        ...current,
        status: current.chapters.length > 0 ? 'review' : 'idle',
        phase: '已取消，可重新处理或重试上传',
        fileStates: nextFileStates,
      };
    });
  };

  const discardTask = async (taskId: string): Promise<boolean> => {
    cancelTask(taskId);
    const discardOp = getOperationSeq(taskId);
    const task = deps.adapter.getTask(taskId);
    if (task === undefined) {
      return false;
    }
    if (task.recovery !== null) {
      deps.adapter.updateTask(taskId, (current) => ({
        ...current,
        status: 'processing',
        phase: '正在释放服务端批次预留…',
      }));
      try {
        await api.cancelBatch({
          workId: task.work.workId,
          requestId: task.recovery.requestId,
        });
      } catch (error) {
        if (!isOperationCurrent(taskId, discardOp)) {
          return false;
        }
        deps.adapter.updateTask(taskId, (current) => ({
          ...current,
          status: 'partial-failed',
          error: formatUploadErrorMessage(error),
        }));
        return false;
      }
      if (!isOperationCurrent(taskId, discardOp)) {
        return false;
      }
    }

    clearTaskRecovery(taskId);
    registry.revokeTask(taskId);
    sourcesByTask.delete(taskId);
    deps.adapter.updateTask(taskId, (current) => ({
      ...current,
      status: 'idle',
      phase: '等待选择文件',
      error: '',
      progress: 0,
      total: 0,
      prepared: false,
      chapters: [],
      fileStates: {},
      recovery: null,
      ignoredCount: 0,
    }));
    return true;
  };

  const cleanupTask = (taskId: string): void => {
    cancelTask(taskId, { skipStateUpdate: true });
    registry.revokeTask(taskId);
    sourcesByTask.delete(taskId);
    operationSeqByTask.delete(taskId);
  };

  const resetSession = (): void => {
    const knownIds = new Set<string>([
      ...sourcesByTask.keys(),
      ...operationSeqByTask.keys(),
      ...processingQueue.map((job) => job.taskId),
      ...uploadQueue.map((job) => job.taskId),
    ]);
    if (activeProcessingTaskId !== null) {
      knownIds.add(activeProcessingTaskId);
    }
    if (activeUploadTaskId !== null) {
      knownIds.add(activeUploadTaskId);
    }
    for (const taskId of knownIds) {
      cancelTask(taskId, { skipStateUpdate: true });
    }
    sourcesByTask.clear();
    operationSeqByTask.clear();
    registry.revokeAll();
  };

  const getSourcesForTest = (taskId: string): ReadonlyArray<ImportSource> =>
    sourcesByTask.get(taskId) ?? [];

  return {
    prepare: enqueuePrepare,
    retryProcessing,
    replaceSource,
    startUpload,
    cancelTask,
    discardTask,
    removeSources,
    cleanupTask,
    resetSession,
    getSourcesForTest,
  };
};
