import { isDefinedError, ORPCError } from '@orpc/client';

import { extractOrpcErrorCode, isSessionInvalidatedError } from '@/lib/orpc';
import type { AdminUploadBatchView } from '@moelian/contracts/admin';
import { FILE_EXT_PATTERN } from '@moelian/contracts/admin';
import { ContentType, NOVEL_INDEX_FILENAME, UploadBatchStatus } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';

import type { BlobUrlRegistry } from './blob-url-registry';
import {
  digestBlob,
  DOCX_EXT_REGEX,
  mangaTargetName,
  matchResumeFiles,
  MAX_CHAPTER_TITLE_LENGTH,
  naturalFileOrder,
} from './kernel/import';
import { parseValidatedNovelIndex } from './kernel/novel';
import { isUploadAbortError } from './kernel/transfer';
import type {
  ImportSource,
  PreparedImportChapter,
  ProcessedImportFile,
  UploadFileStatus,
  UploadRecoveryRecord,
  UploadTask,
  UploadTaskStatus,
  WorkerRequest,
  WorkerResponse,
} from './types';

const WEBP_EXT_REGEX = /\.webp$/;
const UPLOAD_BATCH_EXPIRED_CODE: AppErrorCode = 'UPLOAD_BATCH_EXPIRED';
const EXPIRED_BATCH_MESSAGE = '上传批次已过期，请放弃恢复后重新导入';
const CANCELLED_BATCH_MESSAGE = '上传批次已取消，请放弃恢复后重新导入';

class BatchTerminalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BatchTerminalError';
  }
}

export interface ResolvedUploadFile extends ProcessedImportFile {
  readonly name: string;
}

export interface QueuedProcessingJob {
  readonly taskId: string;
  readonly operationId: number;
  readonly selected: Array<ImportSource>;
  readonly restore: boolean;
  readonly preserveList: boolean;
  readonly originalSources: Array<string>;
  readonly resolve: (chapters: Array<PreparedImportChapter> | undefined) => void;
}

export interface UploadRunnerTaskAdapter {
  readonly getTask: (taskId: string) => UploadTask | undefined;
  readonly updateTask: (taskId: string, updater: (task: UploadTask) => UploadTask) => void;
}

export const resolveChapterOutputFiles = (
  chapter: PreparedImportChapter,
  contentType: ContentType,
): Array<ResolvedUploadFile> =>
  chapter.files.map((file, index) => {
    if (contentType === ContentType.Novel) {
      return { ...file, name: file.sourceName };
    }
    const rawExt = file.sourceName.split('.').pop()?.toLowerCase();
    const extension =
      file.original === true && rawExt !== undefined && rawExt.length > 0 ? rawExt : 'webp';
    return {
      ...file,
      name: mangaTargetName(index).replace(WEBP_EXT_REGEX, `.${extension}`),
    };
  });

export const isTaskBusyStatus = (status: UploadTaskStatus): boolean =>
  status === 'queued-processing' ||
  status === 'processing' ||
  status === 'queued-upload' ||
  status === 'uploading';

export const isChaptersPreparedReady = (chapters: ReadonlyArray<PreparedImportChapter>): boolean =>
  chapters.length > 0 &&
  chapters.every(
    (chapter) =>
      (chapter.error === undefined || chapter.error.length === 0) &&
      chapter.files.length > 0 &&
      chapter.files.every((file) => file.error === undefined || file.error.length === 0),
  );

export const isTaskReadyToUpload = (task: UploadTask): boolean =>
  task.prepared && isChaptersPreparedReady(task.chapters);

export const countUploadedFiles = (
  fileStates: Readonly<Record<string, UploadFileStatus>>,
): number => Object.values(fileStates).filter((status) => status.state === 'Uploaded').length;

export const countChapterFiles = (chapters: ReadonlyArray<PreparedImportChapter>): number =>
  chapters.reduce((sum, chapter) => sum + chapter.files.length, 0);

const isBatchTerminalError = (error: unknown): boolean =>
  error instanceof BatchTerminalError || extractOrpcErrorCode(error) === UPLOAD_BATCH_EXPIRED_CODE;

export const isNonRetryableUploadError = (error: unknown, signal?: AbortSignal): boolean =>
  isUploadAbortError(error, signal) ||
  isBatchTerminalError(error) ||
  isSessionInvalidatedError(error);

export const formatUploadErrorMessage = (error: unknown): string => {
  if (extractOrpcErrorCode(error) === UPLOAD_BATCH_EXPIRED_CODE) {
    return EXPIRED_BATCH_MESSAGE;
  }
  if (error instanceof ORPCError && isDefinedError(error)) {
    const trimmed = error.message.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return error instanceof Error ? error.message : '操作失败，请重试';
};

export const assertBatchUsable = (batch: AdminUploadBatchView): void => {
  if (batch.status === UploadBatchStatus.Expired) {
    throw new BatchTerminalError(EXPIRED_BATCH_MESSAGE);
  }
  if (batch.status === UploadBatchStatus.Cancelled) {
    throw new BatchTerminalError(CANCELLED_BATCH_MESSAGE);
  }
};

const attachPreviewUrl = (
  registry: BlobUrlRegistry,
  taskId: string,
  file: ProcessedImportFile,
): ProcessedImportFile => ({
  ...file,
  previewUrl: file.blob !== null ? registry.acquire(taskId, file.blob) : null,
});

export const restoreChaptersByRecovery = (
  chapters: ReadonlyArray<PreparedImportChapter>,
  recovery: UploadRecoveryRecord,
): Array<PreparedImportChapter> => {
  const pool = [...chapters];
  const ordered: Array<PreparedImportChapter> = [];
  for (const savedChapter of recovery.chapters) {
    const current = pool.find(
      (chapter) =>
        chapter.sourceName === savedChapter.sourceName &&
        chapter.sourceHash === savedChapter.sourceHash,
    );
    if (current === undefined) {
      throw new Error('重新选择的文档与原批次不匹配');
    }
    const files = savedChapter.files.map((savedFile) => {
      const actual = current.files.find(
        (candidate) =>
          candidate.sourceName === savedFile.sourceName &&
          candidate.sourceHash === savedFile.sourceHash,
      );
      if (actual === undefined) {
        throw new Error('重新选择的图片与原批次不匹配');
      }
      return actual;
    });
    matchResumeFiles(
      savedChapter.files,
      files.map((file, index) => ({
        name: savedChapter.files[index]?.name ?? '',
        size: file.size,
        hash: file.hash,
      })),
    );
    ordered.push({
      ...current,
      clientId: savedChapter.clientId,
      title: savedChapter.title,
      files,
    });
  }
  return ordered;
};

const buildMangaChapterShells = (
  processingSources: ReadonlyArray<ImportSource>,
  task: UploadTask,
  preserveList: boolean,
): {
  readonly shells: Array<PreparedImportChapter>;
  readonly chapterBySource: Map<string, string>;
} => {
  const chapterBySource = new Map<string, string>();
  const roots = new Set(processingSources.map(({ name }) => name.split('/')[0]));
  const singleFolder = roots.size === 1;
  const groups = new Set<string>();
  const emptyRecoverySource =
    task.recovery?.chapters.every((chapter) => chapter.sourceName.length === 0) === true;

  for (const { name } of processingSources) {
    const folders = name.split('/').slice(0, -1);
    const group =
      preserveList || task.replaceTarget !== null || emptyRecoverySource
        ? ''
        : folders.slice(0, singleFolder ? 2 : 1).join('/');
    chapterBySource.set(name, group);
    groups.add(group);
  }

  const shells = [...groups].toSorted(naturalFileOrder).map((sourceName) => {
    const fallbackTitle = sourceName.split('/').pop()?.slice(0, MAX_CHAPTER_TITLE_LENGTH);
    const title =
      task.replaceTarget !== null && task.replaceTarget.title.length > 0
        ? task.replaceTarget.title
        : fallbackTitle !== undefined && fallbackTitle.length > 0
          ? fallbackTitle
          : '';
    return {
      clientId: crypto.randomUUID(),
      title,
      sourceName,
      sourceHash: '',
      files: [],
    };
  });

  return { shells, chapterBySource };
};

export interface WorkerDriverContext {
  readonly adapter: UploadRunnerTaskAdapter;
  readonly registry: BlobUrlRegistry;
  readonly createWorker: () => Worker;
  readonly isOperationCurrent: (taskId: string, operationId: number) => boolean;
  readonly bindActiveWorker: (
    taskId: string,
    worker: Worker,
    preserveList: boolean,
    onCancel: () => void,
  ) => void;
  readonly isActiveWorker: (worker: Worker) => boolean;
  readonly releaseActiveWorker: (worker: Worker) => void;
  readonly pumpProcessingQueue: () => void;
}

export const executeProcessingJob = async (
  job: QueuedProcessingJob,
  ctx: WorkerDriverContext,
): Promise<void> => {
  const task = ctx.adapter.getTask(job.taskId);
  if (task === undefined || !ctx.isOperationCurrent(job.taskId, job.operationId)) {
    job.resolve(undefined);
    ctx.pumpProcessingQueue();
    return;
  }

  const contentType = task.work.contentType;
  let outputChapters: Array<PreparedImportChapter> = [];
  let chapterBySource = new Map<string, string>();

  if (contentType === ContentType.Manga) {
    const built = buildMangaChapterShells(job.selected, task, job.preserveList);
    outputChapters = built.shells;
    chapterBySource = built.chapterBySource;
  }

  ctx.adapter.updateTask(job.taskId, (current) => ({
    ...current,
    status: 'processing',
    prepared: job.preserveList ? current.prepared : false,
    error: '',
    phase: '正在读取文件',
    progress: 0,
    total: 0,
    chapters: job.preserveList ? current.chapters : outputChapters,
    fileStates: job.preserveList ? current.fileStates : {},
  }));

  let workerInstance: Worker;
  try {
    workerInstance = ctx.createWorker();
  } catch {
    if (ctx.isOperationCurrent(job.taskId, job.operationId)) {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        status: current.chapters.length > 0 ? 'review' : 'failed',
        error: '无法启动后台处理，请使用新版浏览器',
      }));
    }
    job.resolve(undefined);
    ctx.pumpProcessingQueue();
    return;
  }

  let settled = false;
  let resolvedOutput: Array<PreparedImportChapter> | undefined;
  let resolveFinished: (() => void) | null = null;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const finishJob = (result: Array<PreparedImportChapter> | undefined): void => {
    if (settled) {
      return;
    }
    settled = true;
    resolvedOutput = result;
    ctx.releaseActiveWorker(workerInstance);
    const doneCallback = resolveFinished;
    resolveFinished = null;
    doneCallback?.();
  };

  ctx.bindActiveWorker(job.taskId, workerInstance, job.preserveList, () => {
    finishJob(undefined);
  });

  let messageQueue = Promise.resolve();

  const handleMessage = async (data: WorkerResponse): Promise<void> => {
    if (
      !ctx.isOperationCurrent(job.taskId, job.operationId) ||
      !ctx.isActiveWorker(workerInstance)
    ) {
      return;
    }
    const latestTask = ctx.adapter.getTask(job.taskId);
    if (latestTask === undefined) {
      return;
    }

    if (data.type === 'progress') {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        phase: data.message,
        progress: data.done,
        total: data.total,
      }));
      return;
    }

    if (data.type === 'manga-item') {
      const preparedFile = attachPreviewUrl(ctx.registry, job.taskId, data.file);
      const group = chapterBySource.get(preparedFile.sourceName) ?? '';
      outputChapters = outputChapters.map((chapter) =>
        chapter.sourceName === group
          ? {
              ...chapter,
              files: [...chapter.files, preparedFile],
              pageCount: chapter.files.length + 1,
            }
          : chapter,
      );
      if (!job.preserveList) {
        ctx.adapter.updateTask(job.taskId, (current) => ({
          ...current,
          chapters: outputChapters,
        }));
      }
      return;
    }

    if (data.type === 'novel-item') {
      const fallbackTitle = data.sourceName.split('/').pop()?.replace(DOCX_EXT_REGEX, '');
      const title =
        latestTask.replaceTarget !== null && latestTask.replaceTarget.title.length > 0
          ? latestTask.replaceTarget.title
          : fallbackTitle !== undefined && fallbackTitle.length > 0
            ? fallbackTitle
            : '';
      let chapter: PreparedImportChapter = {
        clientId: crypto.randomUUID(),
        title,
        sourceName: data.sourceName,
        sourceHash: data.sourceHash,
        files: [],
        error: data.error,
      };
      if (chapter.error === undefined) {
        try {
          const imageNames = new Set(
            data.images.map((image) => image.name.replace(FILE_EXT_PATTERN, '')),
          );
          const { blocks, wordCount } = parseValidatedNovelIndex(data.html, imageNames);
          const imageFiles = await Promise.all(
            data.images.map(async (image): Promise<ProcessedImportFile> => {
              const hash = await digestBlob(image.blob);
              return attachPreviewUrl(ctx.registry, job.taskId, {
                sourceName: image.name,
                blob: image.blob,
                size: image.blob.size,
                hash,
                sourceHash: data.sourceHash,
              });
            }),
          );
          const indexBlob = new Blob([JSON.stringify(blocks)], {
            type: 'application/json',
          });
          const indexFile: ProcessedImportFile = {
            sourceName: NOVEL_INDEX_FILENAME,
            blob: indexBlob,
            previewUrl: null,
            size: indexBlob.size,
            hash: await digestBlob(indexBlob),
            sourceHash: data.sourceHash,
          };
          chapter = {
            ...chapter,
            files: [indexFile, ...imageFiles],
            wordCount,
          };
        } catch (error) {
          chapter = {
            ...chapter,
            error: formatUploadErrorMessage(error),
          };
        }
      }
      if (ctx.isOperationCurrent(job.taskId, job.operationId)) {
        outputChapters = [...outputChapters, chapter];
        if (!job.preserveList) {
          ctx.adapter.updateTask(job.taskId, (current) => ({
            ...current,
            chapters: outputChapters,
          }));
        }
      }
      return;
    }

    if (data.type === 'error') {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        status: job.preserveList ? 'review' : 'failed',
        error: data.message,
        phase: '处理失败',
      }));
      finishJob(undefined);
      return;
    }

    if (job.preserveList) {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        progress: current.total,
      }));
      finishJob(outputChapters);
      return;
    }

    const hasProcessingError = outputChapters.some(
      (chapter) =>
        (chapter.error !== undefined && chapter.error.length > 0) ||
        chapter.files.some((file) => file.error !== undefined && file.error.length > 0),
    );
    if (hasProcessingError) {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        status: 'partial-failed',
        prepared: false,
        progress: current.total,
        chapters: outputChapters,
        phase: '部分文件处理失败，请重试失败项',
      }));
      finishJob(undefined);
      return;
    }

    let finalChapters = outputChapters;
    if (job.restore && latestTask.recovery !== null) {
      finalChapters = restoreChaptersByRecovery(outputChapters, latestTask.recovery);
      const keptBlobs = new Set(
        finalChapters.flatMap((chapter) => chapter.files.map((file) => file.blob)),
      );
      const droppedBlobs = outputChapters.flatMap((chapter) =>
        chapter.files.map((file) => file.blob).filter((blob) => !keptBlobs.has(blob)),
      );
      if (droppedBlobs.length > 0) {
        ctx.registry.revokeBlobs(job.taskId, droppedBlobs);
      }
    }

    ctx.adapter.updateTask(job.taskId, (current) => ({
      ...current,
      status: 'review',
      prepared: finalChapters.length > 0,
      progress: current.total,
      chapters: finalChapters,
      phase: '处理完成，请检查标题和顺序后上传',
    }));
    finishJob(undefined);
  };

  workerInstance.addEventListener('error', () => {
    if (
      !ctx.isOperationCurrent(job.taskId, job.operationId) ||
      !ctx.isActiveWorker(workerInstance)
    ) {
      return;
    }
    ctx.adapter.updateTask(job.taskId, (current) => ({
      ...current,
      status: 'failed',
      error: '后台文件处理失败，请检查文件或更换浏览器',
      phase: '处理失败',
    }));
    finishJob(undefined);
  });

  workerInstance.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
    messageQueue = messageQueue
      .then(() => handleMessage(event.data))
      .catch((error: unknown) => {
        if (
          !ctx.isOperationCurrent(job.taskId, job.operationId) ||
          !ctx.isActiveWorker(workerInstance)
        ) {
          return;
        }
        if (!job.preserveList) {
          ctx.registry.revokeTask(job.taskId);
        }
        ctx.adapter.updateTask(job.taskId, (current) => ({
          ...current,
          status: 'failed',
          prepared: false,
          chapters: job.preserveList ? current.chapters : [],
          error: formatUploadErrorMessage(error),
          phase: '处理失败',
        }));
        finishJob(undefined);
      });
  });

  try {
    const recoveryOriginals = job.restore
      ? (task.recovery?.chapters.flatMap((chapter) =>
          chapter.files.filter((file) => file.original === true).map((file) => file.sourceName),
        ) ?? [])
      : [];
    const plainSources: Array<ImportSource> = job.selected.map((source) => ({
      name: source.name,
      file: source.file,
    }));
    const payload: WorkerRequest =
      contentType === ContentType.Manga
        ? {
            type: 'manga',
            originalSources: [...job.originalSources, ...recoveryOriginals],
            sources: plainSources,
          }
        : {
            type: 'novel',
            sources: plainSources,
          };
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage 仅支持 transfer 参数，无 targetOrigin
    workerInstance.postMessage(payload);
  } catch (error) {
    if (ctx.isOperationCurrent(job.taskId, job.operationId)) {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        status: 'failed',
        error: formatUploadErrorMessage(error),
        phase: '处理失败',
      }));
    }
    finishJob(undefined);
  }

  await finished;
  job.resolve(resolvedOutput);
  ctx.pumpProcessingQueue();
};
