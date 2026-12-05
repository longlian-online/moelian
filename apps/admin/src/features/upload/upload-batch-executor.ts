import type {
  AdminUploadBatchCancelBody,
  AdminUploadBatchCancelOutput,
  AdminUploadBatchCompleteOutput,
  AdminUploadBatchCreateBody,
  AdminUploadBatchCreateOutput,
  AdminUploadBatchView,
} from '@moelian/contracts/admin';
import { PublishStatus } from '@moelian/contracts/common';

import type { BlobUrlRegistry } from './blob-url-registry';
import { retryUpload, runConcurrent } from './kernel/import';
import { isUploadAbortError } from './kernel/transfer';
import type { uploadWithProgress } from './kernel/transfer';
import type { UploadFileStatus, UploadRecoveryRecord, UploadTask } from './types';
import {
  assertBatchUsable,
  countChapterFiles,
  countUploadedFiles,
  formatUploadErrorMessage,
  isNonRetryableUploadError,
  resolveChapterOutputFiles,
} from './upload-worker-driver';
import type { UploadRunnerTaskAdapter } from './upload-worker-driver';

const SIGNATURE_REFRESH_INTERVAL_MS = 60_000;
const COS_UPLOAD_CONCURRENCY = 3;
const DEFAULT_RETRY_ATTEMPTS = 3;

export interface UploadSelection {
  readonly chapterClientId: string;
  readonly fileName?: string;
}

export interface QueuedUploadJob {
  readonly taskId: string;
  readonly operationId: number;
  readonly selection?: UploadSelection;
  readonly resolve: () => void;
}

export interface UploadRunnerApi {
  readonly createBatch: (
    body: AdminUploadBatchCreateBody,
    signal?: AbortSignal,
  ) => Promise<AdminUploadBatchCreateOutput>;
  readonly getBatch: (
    id: string,
    chapter?: string,
    signal?: AbortSignal,
  ) => Promise<AdminUploadBatchView>;
  readonly completeChapter: (
    id: string,
    clientId: string,
    signal?: AbortSignal,
  ) => Promise<AdminUploadBatchCompleteOutput>;
  readonly cancelBatch: (
    body: AdminUploadBatchCancelBody,
    signal?: AbortSignal,
  ) => Promise<AdminUploadBatchCancelOutput>;
}

export interface BatchExecutorContext {
  readonly adapter: UploadRunnerTaskAdapter;
  readonly api: UploadRunnerApi;
  readonly registry: BlobUrlRegistry;
  readonly uploadFile: typeof uploadWithProgress;
  readonly now: () => number;
  readonly retryDelayMs: number;
  readonly getOwnerId: () => number | undefined;
  readonly isOperationCurrent: (taskId: string, operationId: number) => boolean;
  readonly persistRecovery: (task: UploadTask, record: UploadRecoveryRecord) => void;
  readonly clearTaskRecovery: (taskId: string) => void;
  readonly releaseChapterBlobs: (taskId: string, chapterClientId: string) => void;
  readonly clearTaskSources: (taskId: string) => void;
  readonly notifyChapterCompleted: (workId: number) => void;
  readonly onTaskCompleted?: (task: UploadTask) => void;
  readonly bindActiveUpload: (taskId: string, controller: AbortController) => void;
  readonly releaseActiveUpload: (controller: AbortController) => boolean;
  readonly pumpUploadQueue: () => void;
}

const isReplacedChapterPublished = (task: UploadTask): boolean =>
  task.replaceTarget?.status === PublishStatus.Published;

export const executeUploadJob = async (
  job: QueuedUploadJob,
  ctx: BatchExecutorContext,
): Promise<void> => {
  const initialTask = ctx.adapter.getTask(job.taskId);
  if (initialTask === undefined || !ctx.isOperationCurrent(job.taskId, job.operationId)) {
    job.resolve();
    ctx.pumpUploadQueue();
    return;
  }

  const controller = new AbortController();
  ctx.bindActiveUpload(job.taskId, controller);
  const { signal } = controller;

  ctx.adapter.updateTask(job.taskId, (current) => ({
    ...current,
    status: 'uploading',
    error: '',
    phase: '正在创建或恢复上传批次',
    total: countChapterFiles(current.chapters),
    progress: countUploadedFiles(current.fileStates),
  }));

  const setFileState = (key: string, nextState: UploadFileStatus): void => {
    if (!ctx.isOperationCurrent(job.taskId, job.operationId)) {
      return;
    }
    ctx.adapter.updateTask(job.taskId, (current) => {
      const nextFileStates = { ...current.fileStates, [key]: nextState };
      return {
        ...current,
        fileStates: nextFileStates,
        progress: countUploadedFiles(nextFileStates),
      };
    });
  };

  try {
    const currentTask = ctx.adapter.getTask(job.taskId);
    if (currentTask === undefined) {
      return;
    }
    let saved = currentTask.recovery;
    if (saved === null) {
      const pendingChapters = currentTask.chapters.filter((chapter) => chapter.completed !== true);
      const ownerId = ctx.getOwnerId();
      saved = {
        ...(ownerId !== undefined ? { ownerId } : {}),
        requestId: crypto.randomUUID(),
        batchId: null,
        contentType: currentTask.work.contentType,
        chapters: pendingChapters.map((chapter) => ({
          clientId: chapter.clientId,
          title: chapter.title.trim(),
          chapterId: currentTask.replaceTarget?.id,
          sourceName: chapter.sourceName,
          sourceHash: chapter.sourceHash,
          files: resolveChapterOutputFiles(chapter, currentTask.work.contentType).map((file) => ({
            name: file.name,
            size: file.size,
            hash: file.hash,
            sourceName: file.sourceName,
            sourceHash: file.sourceHash,
            original: file.original,
          })),
        })),
      };
      ctx.persistRecovery(currentTask, saved);
    }

    let batchId = saved.batchId;
    if (batchId === null) {
      const created = await ctx.api.createBatch(
        {
          requestId: saved.requestId,
          workId: currentTask.work.workId,
          contentType: currentTask.work.contentType,
          chapters: saved.chapters.map((chapter) => ({
            clientId: chapter.clientId,
            title: chapter.title,
            chapterId: chapter.chapterId,
            files: chapter.files.map((file) => ({ name: file.name, size: file.size })),
          })),
        },
        signal,
      );
      signal.throwIfAborted();
      batchId = created.id;
      saved = { ...saved, batchId };
      ctx.persistRecovery(currentTask, saved);
    }

    const activeBatchId: string = batchId;
    // 签名有效期 300 秒；按请求发出时刻记账，确保大章节尾页提前续签。
    let signedAt = ctx.now();
    let batch = await ctx.api.getBatch(activeBatchId, undefined, signal);
    signal.throwIfAborted();
    assertBatchUsable(batch);

    const uploadSingleChapter = async (
      chapterClientId: string,
      currentBatch: AdminUploadBatchView,
      currentSignedAt: number,
    ): Promise<{
      readonly batch: AdminUploadBatchView;
      readonly signedAt: number;
      readonly stop: boolean;
    }> => {
      signal.throwIfAborted();
      const latest = ctx.adapter.getTask(job.taskId);
      const chapter = latest?.chapters.find((item) => item.clientId === chapterClientId);
      if (latest === undefined || chapter === undefined) {
        return { batch: currentBatch, signedAt: currentSignedAt, stop: true };
      }
      const remote = currentBatch.chapters.find((item) => item.clientId === chapter.clientId);
      if (remote === undefined) {
        throw new Error('批次章节不匹配');
      }

      if (remote.chapterId !== null) {
        ctx.adapter.updateTask(job.taskId, (current) => {
          const nextFileStates = { ...current.fileStates };
          for (const remoteFile of remote.files) {
            nextFileStates[`${chapter.clientId}:${remoteFile.name}`] = {
              state: 'Uploaded',
              progress: 100,
            };
          }
          return {
            ...current,
            chapters: current.chapters.map((item) =>
              item.clientId === chapter.clientId
                ? {
                    ...item,
                    completed: true,
                    chapterId: remote.chapterId ?? undefined,
                    published: isReplacedChapterPublished(current),
                  }
                : item,
            ),
            fileStates: nextFileStates,
            progress: countUploadedFiles(nextFileStates),
          };
        });
        ctx.releaseChapterBlobs(job.taskId, chapter.clientId);
        ctx.notifyChapterCompleted(latest.work.workId);
        return { batch: currentBatch, signedAt: currentSignedAt, stop: false };
      }

      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        phase: `正在上传：${chapter.title}`,
        chapters: current.chapters.map((item) =>
          item.clientId === chapter.clientId ? { ...item, uploadError: undefined } : item,
        ),
      }));

      const localFiles = resolveChapterOutputFiles(chapter, latest.work.contentType);
      const filesToProcess = remote.files.filter(
        (remoteFile) =>
          job.selection?.fileName === undefined ||
          job.selection.fileName === remoteFile.name ||
          remoteFile.uploaded,
      );

      await runConcurrent(filesToProcess, COS_UPLOAD_CONCURRENCY, async (remoteFile) => {
        signal.throwIfAborted();
        const key = `${chapter.clientId}:${remoteFile.name}`;
        if (remoteFile.uploaded) {
          setFileState(key, { state: 'Uploaded', progress: 100 });
          return;
        }
        const localInput = localFiles.find(
          (candidate) => candidate.name === remoteFile.name && candidate.size === remoteFile.size,
        );
        if (localInput?.blob === null || localInput === undefined || remoteFile.url === null) {
          setFileState(key, { state: 'Failed', error: '文件或上传地址不匹配' });
          return;
        }
        const uploadBlob = localInput.blob;
        setFileState(key, { state: 'Uploading', progress: 0 });
        try {
          let attempt = 0;
          let targetFile = remoteFile;
          let issuedAt = currentSignedAt;
          await retryUpload(
            async () => {
              if (attempt > 0 || ctx.now() - issuedAt > SIGNATURE_REFRESH_INTERVAL_MS) {
                const requestedAt = ctx.now();
                const refreshed = await ctx.api.getBatch(activeBatchId, chapter.clientId, signal);
                signal.throwIfAborted();
                assertBatchUsable(refreshed);
                const found = refreshed.chapters
                  .find((item) => item.clientId === chapter.clientId)
                  ?.files.find(
                    (item) => item.name === remoteFile.name && item.size === remoteFile.size,
                  );
                if (found === undefined) {
                  throw new Error('批次文件不匹配');
                }
                targetFile = found;
                issuedAt = requestedAt;
              }
              attempt += 1;
              if (targetFile.uploaded) {
                return;
              }
              if (targetFile.url === null) {
                throw new Error('上传地址已失效，请恢复批次');
              }
              setFileState(key, { state: 'Uploading', progress: 0 });
              await ctx.uploadFile(targetFile.url, uploadBlob, signal, (percent) => {
                if (!signal.aborted) {
                  setFileState(key, { state: 'Uploading', progress: percent });
                }
              });
              signal.throwIfAborted();
            },
            signal,
            DEFAULT_RETRY_ATTEMPTS,
            ctx.retryDelayMs,
            (error) => !isNonRetryableUploadError(error, signal),
          );
          setFileState(key, { state: 'Uploaded', progress: 100 });
        } catch (error) {
          if (isNonRetryableUploadError(error, signal)) {
            throw error;
          }
          setFileState(key, { state: 'Failed', error: '文件上传失败，请重试' });
        }
      });

      const afterUploadTask = ctx.adapter.getTask(job.taskId);
      if (afterUploadTask === undefined) {
        return { batch: currentBatch, signedAt: currentSignedAt, stop: true };
      }
      const hasPendingOrFailed = remote.files.some(
        (remoteFile) =>
          afterUploadTask.fileStates[`${chapter.clientId}:${remoteFile.name}`]?.state !==
          'Uploaded',
      );
      if (hasPendingOrFailed) {
        ctx.adapter.updateTask(job.taskId, (current) => ({
          ...current,
          chapters: current.chapters.map((item) =>
            item.clientId === chapter.clientId
              ? { ...item, uploadError: '存在上传失败文件，点击重试上传' }
              : item,
          ),
        }));
        return { batch: currentBatch, signedAt: currentSignedAt, stop: false };
      }

      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        phase: `正在校验：${chapter.title}`,
      }));

      try {
        const completed = await ctx.api.completeChapter(activeBatchId, chapter.clientId, signal);
        signal.throwIfAborted();
        ctx.adapter.updateTask(job.taskId, (current) => ({
          ...current,
          chapters: current.chapters.map((item) =>
            item.clientId === chapter.clientId
              ? {
                  ...item,
                  completed: true,
                  chapterId: completed.chapterId,
                  pageCount: completed.pageCount,
                  wordCount: completed.wordCount,
                  published: isReplacedChapterPublished(current),
                  uploadError: undefined,
                }
              : item,
          ),
        }));
        ctx.releaseChapterBlobs(job.taskId, chapter.clientId);
        ctx.notifyChapterCompleted(afterUploadTask.work.workId);
      } catch (error) {
        if (isNonRetryableUploadError(error, signal)) {
          throw error;
        }
        ctx.adapter.updateTask(job.taskId, (current) => ({
          ...current,
          chapters: current.chapters.map((item) =>
            item.clientId === chapter.clientId
              ? { ...item, uploadError: formatUploadErrorMessage(error) }
              : item,
          ),
        }));
      }

      const postCompleteTask = ctx.adapter.getTask(job.taskId);
      const hasRemainingChapters =
        postCompleteTask?.chapters.some(
          (item) =>
            item.completed !== true &&
            (job.selection === undefined || job.selection.chapterClientId === item.clientId),
        ) ?? false;
      if (!hasRemainingChapters) {
        return { batch: currentBatch, signedAt: currentSignedAt, stop: false };
      }

      // 每章转正后刷新整批签名，防止后续章节命中过期地址。
      const requestedAt = ctx.now();
      const refreshedBatch = await ctx.api.getBatch(activeBatchId, undefined, signal);
      signal.throwIfAborted();
      assertBatchUsable(refreshedBatch);
      return { batch: refreshedBatch, signedAt: requestedAt, stop: false };
    };

    const chapterIds = currentTask.chapters.map((chapter) => chapter.clientId);
    for (const chapterClientId of chapterIds) {
      const snapshot = ctx.adapter.getTask(job.taskId);
      const chapter = snapshot?.chapters.find((item) => item.clientId === chapterClientId);
      if (chapter === undefined || chapter.completed === true) {
        continue;
      }
      if (job.selection !== undefined && job.selection.chapterClientId !== chapterClientId) {
        continue;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- 章节需按序上传、转正并刷新后续批次临时签名
      const step = await uploadSingleChapter(chapterClientId, batch, signedAt);
      batch = step.batch;
      signedAt = step.signedAt;
      if (step.stop) {
        break;
      }
    }

    if (!ctx.isOperationCurrent(job.taskId, job.operationId)) {
      return;
    }

    const finalTask = ctx.adapter.getTask(job.taskId);
    if (finalTask === undefined) {
      return;
    }
    if (finalTask.chapters.every((chapter) => chapter.completed === true)) {
      ctx.clearTaskRecovery(job.taskId);
      ctx.registry.revokeTask(job.taskId);
      ctx.clearTaskSources(job.taskId);
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        status: 'completed',
        error: '',
        phase: '全部章节上传并校验完成，可立即发布',
        chapters: current.chapters.map((chapter) => ({
          ...chapter,
          files: chapter.files.map((file) => ({ ...file, blob: null, previewUrl: null })),
        })),
      }));
      const completedSnapshot = ctx.adapter.getTask(job.taskId);
      if (completedSnapshot !== undefined) {
        ctx.onTaskCompleted?.(completedSnapshot);
      }
    } else {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        status: 'partial-failed',
        phase: '部分章节尚未完成，点击重试上传仅补传失败项',
      }));
    }
  } catch (error) {
    if (ctx.isOperationCurrent(job.taskId, job.operationId) && !isUploadAbortError(error, signal)) {
      ctx.adapter.updateTask(job.taskId, (current) => ({
        ...current,
        status: 'failed',
        error: formatUploadErrorMessage(error),
        phase: '上传中断，可检查提示后重试',
      }));
    }
  } finally {
    const releasedSlot = ctx.releaseActiveUpload(controller);
    job.resolve();
    if (releasedSlot) {
      ctx.pumpUploadQueue();
    }
  }
};
