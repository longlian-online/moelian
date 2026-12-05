import { createORPCErrorFromJson } from '@orpc/client';
import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlobUrlRegistry } from '@/features/upload/blob-url-registry';
import { digestBlob } from '@/features/upload/kernel/import';
import type { uploadWithProgress } from '@/features/upload/kernel/transfer';
import type {
  ProcessedImportFile,
  UploadTask,
  UploadWorkTarget,
  WorkerRequest,
  WorkerResponse,
} from '@/features/upload/types';
import {
  createUploadCenterStore,
  selectCapsuleSummary,
  useUploadCenterStore,
} from '@/features/upload/upload-center.store';
import {
  buildUploadRecoveryKey,
  readUploadRecovery,
  UploadRecoveryRecordSchema,
} from '@/features/upload/upload-recovery';
import { isTaskReadyToUpload, resolveChapterOutputFiles } from '@/features/upload/upload-runner';
import type { UploadRunnerApi } from '@/features/upload/upload-runner';
import { useUploadBeforeUnloadGuard } from '@/features/upload/useUploadBeforeUnloadGuard';
import { orpc } from '@/lib/orpc';
import { createAppQueryClient } from '@/lib/query-client';
import type { AdminUploadBatchView } from '@moelian/contracts/admin';
import { ContentType, PublishStatus, UploadBatchStatus } from '@moelian/contracts/common';

const SAMPLE_EXPIRES_AT = '2026-12-06T12:00:00.000Z';

const GuardProbe = () => {
  useUploadBeforeUnloadGuard();
  return null;
};

const createWorkTarget = (overrides: Partial<UploadWorkTarget> = {}): UploadWorkTarget => ({
  workId: 1,
  workTitle: '测试漫画',
  contentType: ContentType.Manga,
  workStatus: PublishStatus.Draft,
  ...overrides,
});

const createMockMangaFile = (
  sourceName: string,
  error?: string,
  content = 'x',
): ProcessedImportFile => {
  const blob = new Blob([content], { type: 'image/webp' });
  return {
    sourceName,
    error,
    blob,
    size: blob.size,
    hash: sourceName,
    sourceHash: 's',
  };
};

const createBatchView = (
  url: string | null,
  overrides: Partial<AdminUploadBatchView> = {},
): AdminUploadBatchView => ({
  id: '00000000-0000-4000-8000-000000000001',
  workId: 1,
  contentType: ContentType.Manga,
  status: UploadBatchStatus.Pending,
  expiresAt: SAMPLE_EXPIRES_AT,
  chapters: [
    {
      clientId: 'c',
      title: '一',
      sortOrder: 1,
      targetChapterId: null,
      chapterId: null,
      files: [{ name: '000001.webp', size: 1, uploaded: false, url }],
    },
  ],
  ...overrides,
});

class MockUploadWorker implements Worker {
  private readonly messageListeners: Array<EventListener> = [];
  private readonly errorListeners: Array<EventListener> = [];
  onmessage: ((this: Worker, ev: MessageEvent) => unknown) | null = null;
  onmessageerror: ((this: Worker, ev: MessageEvent) => unknown) | null = null;
  onerror: ((this: AbstractWorker, ev: ErrorEvent) => unknown) | null = null;
  terminated = false;
  sent: WorkerRequest | null = null;

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (typeof listener !== 'function') {
      return;
    }
    if (type === 'message') {
      this.messageListeners.push(listener);
    } else if (type === 'error') {
      this.errorListeners.push(listener);
    }
  }

  removeEventListener(): void {
    // pass
  }

  dispatchEvent(): boolean {
    return true;
  }

  postMessage(message: WorkerRequest): void {
    structuredClone(message.sources);
    this.sent = message;
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(data: WorkerResponse): void {
    const event = new MessageEvent<WorkerResponse>('message', { data });
    for (const listener of this.messageListeners) {
      listener(event);
    }
  }
}

interface HarnessOptions {
  readonly api?: Partial<UploadRunnerApi>;
  readonly uploadFile?: typeof uploadWithProgress;
  readonly now?: () => number;
  readonly getOwnerId?: () => number | undefined;
}

const createHarness = (options: HarnessOptions = {}) => {
  const workers: Array<MockUploadWorker> = [];
  const blobRegistry = createBlobUrlRegistry();
  const testQueryClient = createAppQueryClient();
  const invalidateSpy = vi.spyOn(testQueryClient, 'invalidateQueries');
  const defaultUpload = vi.fn<typeof uploadWithProgress>(async () => undefined);

  const api: UploadRunnerApi = {
    createBatch:
      options.api?.createBatch ??
      vi.fn<UploadRunnerApi['createBatch']>(async () => ({
        id: '00000000-0000-4000-8000-000000000001',
      })),
    getBatch:
      options.api?.getBatch ??
      vi.fn<UploadRunnerApi['getBatch']>(async () => createBatchView('https://cos.test/file')),
    completeChapter:
      options.api?.completeChapter ??
      vi.fn<UploadRunnerApi['completeChapter']>(async () => ({
        chapterId: 1,
        pageCount: 1,
        wordCount: null,
      })),
    cancelBatch:
      options.api?.cancelBatch ??
      vi.fn<UploadRunnerApi['cancelBatch']>(async () => ({ cancelled: true })),
  };

  const bundle = createUploadCenterStore({
    runnerDeps: {
      api,
      queryClient: testQueryClient,
      blobRegistry,
      uploadFile: options.uploadFile ?? defaultUpload,
      createWorker: () => {
        const instance = new MockUploadWorker();
        workers.push(instance);
        return instance;
      },
      now: options.now,
      getOwnerId: options.getOwnerId,
      retryDelayMs: 0,
    },
  });

  const workerAt = (index: number): MockUploadWorker => {
    const instance = workers[index];
    if (instance === undefined) {
      throw new Error(`missing worker at ${index}`);
    }
    return instance;
  };

  const getTask = (taskId: string): UploadTask => {
    const task = bundle.store.getState().tasks[taskId];
    if (task === undefined) {
      throw new Error(`missing task ${taskId}`);
    }
    return task;
  };

  return {
    ...bundle,
    api,
    workers,
    workerAt,
    getTask,
    blobRegistry,
    testQueryClient,
    invalidateSpy,
    uploadFile: options.uploadFile ?? defaultUpload,
  };
};

beforeEach(() => {
  localStorage.clear();
  useUploadCenterStore.getState().resetForTest();
});

afterEach(() => {
  useUploadCenterStore.getState().resetForTest();
  vi.restoreAllMocks();
});

describe('UploadCenter 状态机与单执行槽调度', () => {
  it('取消后旧 Worker 晚到的完成消息不能终止新处理任务', async () => {
    const { store, workerAt, getTask } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const sources = [{ name: '1.png', file: new File(['a'], '1.png') }];

    const first = store.getState().prepareTaskFiles(taskId, sources);
    workerAt(0).emit({ type: 'done' });
    store.getState().cancelTask(taskId);
    const second = store.getState().prepareTaskFiles(taskId, sources);

    await Promise.resolve();
    await Promise.resolve();
    expect(workerAt(1).terminated).toBe(false);
    expect(getTask(taskId).status).toBe('processing');

    workerAt(1).emit({ type: 'done' });
    await Promise.all([first, second]);
  });

  it('签名过期重试会查询新地址，不持续使用过期签名', async () => {
    let reads = 0;
    const uploadedUrls: Array<string> = [];
    const { store, getTask } = createHarness({
      api: {
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () => {
          reads += 1;
          return createBatchView(reads === 1 ? 'https://cos.test/old' : 'https://cos.test/new');
        }),
      },
      uploadFile: vi.fn<typeof uploadWithProgress>(async (url, _blob, _signal, onProgress) => {
        uploadedUrls.push(url);
        onProgress(50);
        if (!url.endsWith('/new')) {
          throw new Error('签名过期');
        }
      }),
    });

    const taskId = store.getState().openBatchImport(createWorkTarget());
    const blob = new Blob(['a'], { type: 'image/webp' });
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          prepared: true,
          status: 'review',
          chapters: [
            {
              clientId: 'c',
              title: '一',
              sourceName: '',
              sourceHash: '',
              files: [{ sourceName: '1.png', sourceHash: 'hash', hash: 'hash', blob, size: 1 }],
            },
          ],
        },
      },
    }));

    await store.getState().startUpload(taskId);
    expect(getTask(taskId).chapters[0]?.completed).toBe(true);
    expect(uploadedUrls).toEqual(['https://cos.test/old', 'https://cos.test/new']);
  });

  it('传入 Proxy 包装的选择列表给 Worker 时只发送可结构化克隆的普通对象', async () => {
    const { store, workerAt } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const proxied = new Proxy([{ name: '1.png', file: new File(['a'], '1.png') }], {});

    const pending = store
      .getState()
      .prepareTaskFiles(taskId, proxied)
      .catch((error: unknown) => error);
    workerAt(0).emit({ type: 'done' });
    expect(await pending).toBeUndefined();
  });

  it('恢复小说时允许重新选择已从预览移除的原文档并计算字数', async () => {
    const indexBlob = new Blob([JSON.stringify([{ type: 'text', content: 'A' }])], {
      type: 'application/json',
    });
    const indexHash = await digestBlob(indexBlob);
    const key = buildUploadRecoveryKey(2, ContentType.Novel);
    localStorage.setItem(
      key,
      JSON.stringify({
        requestId: 'r',
        batchId: '00000000-0000-4000-8000-000000000002',
        contentType: 'Novel',
        chapters: [
          {
            clientId: 'saved',
            title: 'A',
            sourceName: 'A.docx',
            sourceHash: 'hash-a',
            files: [
              {
                name: 'index.json',
                size: indexBlob.size,
                hash: indexHash,
                sourceName: 'index.json',
                sourceHash: 'hash-a',
              },
            ],
          },
        ],
      }),
    );

    const { store, workerAt, getTask } = createHarness();
    const taskId = store
      .getState()
      .openBatchImport(
        createWorkTarget({ workId: 2, workTitle: '测试小说', contentType: ContentType.Novel }),
      );
    const pending = store.getState().prepareTaskFiles(taskId, [
      { name: 'A.docx', file: new File(['a'], 'A.docx') },
      { name: 'B.docx', file: new File(['b'], 'B.docx') },
    ]);
    workerAt(0).emit({
      type: 'novel-item',
      sourceName: 'A.docx',
      sourceHash: 'hash-a',
      html: '<p>A</p>',
      images: [],
    });
    workerAt(0).emit({
      type: 'novel-item',
      sourceName: 'B.docx',
      sourceHash: 'hash-b',
      html: '<p>B</p>',
      images: [],
    });
    workerAt(0).emit({ type: 'done' });
    await pending;

    const task = getTask(taskId);
    expect(task.error).toBe('');
    expect(task.prepared).toBe(true);
    expect(task.chapters.map((chapter) => chapter.title)).toEqual(['A']);
    expect(task.chapters[0]?.wordCount).toBe(1);
  });

  it('替换入口提交原章节 ID，而不是创建重名新章节', async () => {
    const createBatch = vi.fn<UploadRunnerApi['createBatch']>(async () => ({
      id: '00000000-0000-4000-8000-000000000003',
    }));
    const { store, getTask } = createHarness({
      api: {
        createBatch,
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () =>
          createBatchView(null, {
            id: '00000000-0000-4000-8000-000000000003',
            status: UploadBatchStatus.Completed,
            chapters: [
              {
                clientId: 'c',
                title: '原章节',
                sortOrder: 1,
                targetChapterId: 42,
                chapterId: 42,
                files: [{ name: '000001.webp', size: 1, uploaded: true, url: null }],
              },
            ],
          }),
        ),
      },
    });

    const taskId = store
      .getState()
      .openChapterReplace(createWorkTarget(), { id: 42, title: '原章节' });
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          prepared: true,
          status: 'review',
          chapters: [
            {
              clientId: 'c',
              title: '原章节',
              sourceName: '',
              sourceHash: '',
              files: [createMockMangaFile('1.png')],
            },
          ],
        },
      },
    }));

    await store.getState().startUpload(taskId);
    expect(createBatch.mock.calls[0]?.[0].chapters[0]?.chapterId).toBe(42);
    expect(getTask(taskId).chapters[0]?.chapterId).toBe(42);
  });

  it('重排漫画页序与章节顺序不可变更新，输出文件名随确认后的顺序生成', () => {
    const { store, getTask } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const files = ['1.png', '2.png', '10.png'].map((name) => createMockMangaFile(name));
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          status: 'review',
          chapters: [
            { clientId: 'c1', title: '第一话', sourceName: '1', sourceHash: 's', files },
            { clientId: 'c2', title: '第二话', sourceName: '2', sourceHash: 's', files: [] },
          ],
        },
      },
    }));

    store.getState().reorderMangaPages(taskId, 'c1', 0, 1);
    expect(getTask(taskId).chapters[0]?.files.map((file) => file.sourceName)).toEqual([
      '2.png',
      '1.png',
      '10.png',
    ]);
    store.getState().reorderMangaPages(taskId, 'c1', 2, 1);
    expect(getTask(taskId).chapters[0]?.files.map((file) => file.sourceName)).toEqual([
      '2.png',
      '10.png',
      '1.png',
    ]);
    const chapter = getTask(taskId).chapters[0];
    expect(
      chapter !== undefined
        ? resolveChapterOutputFiles(chapter, ContentType.Manga).map((file) => file.name)
        : [],
    ).toEqual(['000001.webp', '000002.webp', '000003.webp']);

    store.getState().reorderChapters(taskId, 0, 1);
    expect(getTask(taskId).chapters.map((item) => item.clientId)).toEqual(['c2', 'c1']);
  });

  it('单文件处理重试只处理目标文件，并保留标题和手动页序', async () => {
    const { store, workerAt, getTask } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const initialChapters = [
      {
        clientId: 'c',
        title: '自定义标题',
        sourceName: 'x',
        sourceHash: 's',
        files: [
          createMockMangaFile('3.png', '失败'),
          createMockMangaFile('1.png'),
          createMockMangaFile('2.png', '失败'),
        ],
      },
    ];
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: { ...getTask(taskId), status: 'partial-failed', chapters: initialChapters },
      },
    }));

    const pending = store.getState().retryTaskProcessing(taskId, '2.png');
    expect(getTask(taskId).chapters).toBe(initialChapters);
    expect(workerAt(0).sent?.sources).toHaveLength(1);

    workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('2.png') });
    workerAt(0).emit({ type: 'done' });
    await pending;

    const chapter = getTask(taskId).chapters[0];
    expect(chapter?.title).toBe('自定义标题');
    expect(chapter?.files.map((file) => file.sourceName)).toEqual(['3.png', '1.png', '2.png']);
    expect(chapter?.files[0]?.error).toBe('失败');
    expect(chapter?.files[2]?.error).toBeUndefined();
  });

  it('单文件上传重试不会补传其他失败项，也不会提前确认章节', async () => {
    const completeChapter = vi.fn<UploadRunnerApi['completeChapter']>(async () => ({
      chapterId: 1,
      pageCount: 2,
      wordCount: null,
    }));
    const uploadSpy = vi.fn<typeof uploadWithProgress>(async () => undefined);
    const { store, getTask } = createHarness({
      api: {
        completeChapter,
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () =>
          createBatchView('https://cos.test/one', {
            chapters: [
              {
                clientId: 'c',
                title: '章节',
                sortOrder: 1,
                targetChapterId: null,
                chapterId: null,
                files: [
                  { name: '000001.webp', size: 1, uploaded: false, url: 'https://cos.test/one' },
                  { name: '000002.webp', size: 1, uploaded: false, url: 'https://cos.test/two' },
                ],
              },
            ],
          }),
        ),
      },
      uploadFile: uploadSpy,
    });

    const taskId = store.getState().openBatchImport(createWorkTarget());
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          prepared: true,
          status: 'partial-failed',
          fileStates: { 'c:000002.webp': { state: 'Failed', error: '第二个失败' } },
          chapters: [
            {
              clientId: 'c',
              title: '章节',
              sourceName: 'x',
              sourceHash: 's',
              files: [createMockMangaFile('a'), createMockMangaFile('b')],
            },
          ],
        },
      },
    }));

    await store.getState().retryUploadFile(taskId, 'c', 0);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0]?.[0]).toBe('https://cos.test/one');
    expect(getTask(taskId).fileStates['c:000001.webp']?.state).toBe('Uploaded');
    expect(getTask(taskId).fileStates['c:000002.webp']?.state).toBe('Failed');
    expect(getTask(taskId).chapters[0]?.completed).not.toBe(true);
    expect(completeChapter).not.toHaveBeenCalled();
  });

  it('替换失败图片使用新文件并保留章节标题、原位置且立即释放旧 ObjectURL', async () => {
    let urlSeq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      urlSeq += 1;
      return `blob:replace-${urlSeq}`;
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const { store, workerAt, getTask, blobRegistry, runner } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const badFile = createMockMangaFile('folder/b.png', '尺寸超限', 'old');
    const badBlob = badFile.blob;
    if (badBlob === null) {
      throw new Error('expected blob');
    }
    const oldPreviewUrl = blobRegistry.acquire(taskId, badBlob);

    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          status: 'partial-failed',
          chapters: [
            {
              clientId: 'c',
              title: '自定义',
              sourceName: '',
              sourceHash: 's',
              files: [createMockMangaFile('folder/a.png', undefined, 'old'), badFile],
            },
          ],
        },
      },
    }));

    const replacementFile = new File(['new'], 'fixed.png');
    const pending = store.getState().replaceTaskSource(taskId, 'c', 1, replacementFile);
    await Promise.resolve();
    expect(revokeSpy).toHaveBeenCalledWith(oldPreviewUrl);
    expect(workerAt(0).sent?.sources).toEqual([
      { name: 'folder/fixed.png', file: replacementFile },
    ]);

    workerAt(0).emit({
      type: 'manga-item',
      file: createMockMangaFile('folder/fixed.png', undefined, 'new'),
    });
    workerAt(0).emit({ type: 'done' });
    await pending;

    const task = getTask(taskId);
    expect(task.chapters[0]?.title).toBe('自定义');
    expect(task.chapters[0]?.files.map((item) => item.sourceName)).toEqual([
      'folder/a.png',
      'folder/fixed.png',
    ]);
    expect(runner.getSourcesForTest(taskId).some((source) => source.file === replacementFile)).toBe(
      true,
    );
    expect(isTaskReadyToUpload(task)).toBe(true);
  });

  it('替换已开始上传的文档会取消旧批次，新批次不包含已完成章节', async () => {
    const cancelBatch = vi.fn<UploadRunnerApi['cancelBatch']>(async () => ({ cancelled: true }));
    const createBatch = vi.fn<UploadRunnerApi['createBatch']>(async () => ({
      id: '00000000-0000-4000-8000-000000000009',
    }));
    const uploadSpy = vi.fn<typeof uploadWithProgress>(async () => undefined);
    let activeTaskId = '';
    const harness = createHarness({
      api: {
        cancelBatch,
        createBatch,
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async (batchId) => {
          const task = harness.getTask(activeTaskId);
          const pendingChapter = task.chapters[1];
          if (batchId === 'old-batch') {
            return createBatchView(null, {
              id: 'old-batch',
              contentType: ContentType.Novel,
              chapters: [
                {
                  clientId: 'done',
                  title: '已完成',
                  sortOrder: 1,
                  targetChapterId: null,
                  chapterId: 9,
                  files: [],
                },
                {
                  clientId: 'pending',
                  title: '保留标题',
                  sortOrder: 2,
                  targetChapterId: null,
                  chapterId: null,
                  files: [],
                },
              ],
            });
          }
          return createBatchView('https://cos.test/new', {
            id: batchId,
            contentType: ContentType.Novel,
            chapters: [
              {
                clientId: 'pending',
                title: pendingChapter?.title ?? '保留标题',
                sortOrder: 2,
                targetChapterId: null,
                chapterId: pendingChapter?.completed === true ? 10 : null,
                files:
                  pendingChapter !== undefined
                    ? resolveChapterOutputFiles(pendingChapter, ContentType.Novel).map((file) => ({
                        name: file.name,
                        size: file.size,
                        uploaded: false,
                        url: 'https://cos.test/new',
                      }))
                    : [],
              },
            ],
          });
        }),
        completeChapter: vi.fn<UploadRunnerApi['completeChapter']>(async () => ({
          chapterId: 10,
          pageCount: null,
          wordCount: 4,
        })),
      },
      uploadFile: uploadSpy,
    });

    activeTaskId = harness.store
      .getState()
      .openBatchImport(createWorkTarget({ contentType: ContentType.Novel }));
    const doneBlob = new Blob(['[{"type":"text","content":"done"}]']);
    harness.store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [activeTaskId]: {
          ...harness.getTask(activeTaskId),
          status: 'partial-failed',
          recovery: {
            requestId: 'old-req',
            batchId: 'old-batch',
            contentType: ContentType.Novel,
            chapters: [],
          },
          chapters: [
            {
              clientId: 'done',
              title: '已完成',
              sourceName: 'done.docx',
              sourceHash: 's',
              completed: true,
              chapterId: 9,
              files: [
                {
                  sourceName: 'index.json',
                  blob: doneBlob,
                  size: doneBlob.size,
                  hash: 'h',
                  sourceHash: 's',
                },
              ],
            },
            {
              clientId: 'pending',
              title: '保留标题',
              sourceName: 'bad.docx',
              sourceHash: 'b',
              error: '损坏文档',
              files: [],
            },
          ],
        },
      },
    }));

    const pending = harness.store
      .getState()
      .replaceTaskSource(activeTaskId, 'pending', undefined, new File(['fixed'], 'fixed.docx'));
    await vi.waitFor(() => {
      expect(harness.workers).toHaveLength(1);
    });
    expect(cancelBatch).toHaveBeenCalledWith({ workId: 1, requestId: 'old-req' });

    harness.workerAt(0).emit({
      type: 'novel-item',
      sourceName: 'fixed.docx',
      sourceHash: 'new-hash',
      html: '<p>修正正文</p>',
      images: [],
    });
    harness.workerAt(0).emit({ type: 'done' });
    await pending;

    expect(harness.getTask(activeTaskId).chapters.map((chapter) => chapter.title)).toEqual([
      '已完成',
      '保留标题',
    ]);
    expect(harness.getTask(activeTaskId).recovery).toBeNull();

    await harness.store.getState().startUpload(activeTaskId);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(createBatch.mock.calls[0]?.[0].chapters.map((chapter) => chapter.clientId)).toEqual([
      'pending',
    ]);
    expect(harness.getTask(activeTaskId).chapters[1]?.completed).toBe(true);
  });

  it('原图替换在处理期间保留列表，并按原格式命名上传文件', async () => {
    const { store, workerAt, getTask } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const initialChapters = [
      {
        clientId: 'c',
        title: '保留标题',
        sourceName: '',
        sourceHash: 's',
        files: [createMockMangaFile('bad.png', '尺寸超限', 'old')],
      },
    ];
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: { ...getTask(taskId), status: 'partial-failed', chapters: initialChapters },
      },
    }));

    const file = new File(['original'], 'fixed.png', { type: 'image/png' });
    const pending = store.getState().replaceTaskSource(taskId, 'c', 0, file, true);
    await Promise.resolve();
    expect(getTask(taskId).chapters).toBe(initialChapters);
    const firstSent = workerAt(0).sent;
    expect(firstSent?.type === 'manga' ? firstSent.originalSources : undefined).toContain(
      'fixed.png',
    );

    workerAt(0).emit({
      type: 'manga-item',
      file: {
        sourceName: 'fixed.png',
        blob: file,
        size: file.size,
        hash: 'new',
        sourceHash: 'new',
        original: true,
      },
    });
    workerAt(0).emit({ type: 'done' });
    await pending;

    const chapter = getTask(taskId).chapters[0];
    expect(chapter?.title).toBe('保留标题');
    expect(
      chapter !== undefined ? resolveChapterOutputFiles(chapter, ContentType.Manga)[0]?.name : '',
    ).toBe('000001.png');
    expect(chapter?.files[0]?.size).toBe(file.size);
  });

  it('刷新恢复原图批次时重新选择的文件仍按原图处理', async () => {
    const file = new File(['original'], 'long.png', { type: 'image/png' });
    const hash = await digestBlob(file);
    localStorage.setItem(
      buildUploadRecoveryKey(1, ContentType.Manga),
      JSON.stringify({
        requestId: 'raw',
        batchId: '00000000-0000-4000-8000-000000000011',
        contentType: 'Manga',
        chapters: [
          {
            clientId: 'c',
            title: '原图章节',
            sourceName: '',
            sourceHash: '',
            files: [
              {
                name: '000001.png',
                sourceName: 'long.png',
                sourceHash: hash,
                hash,
                size: file.size,
                original: true,
              },
            ],
          },
        ],
      }),
    );

    const { store, workerAt, getTask } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const pending = store.getState().prepareTaskFiles(taskId, [{ name: 'long.png', file }]);
    const resumedSent = workerAt(0).sent;
    expect(resumedSent?.type === 'manga' ? resumedSent.originalSources : undefined).toContain(
      'long.png',
    );

    workerAt(0).emit({
      type: 'manga-item',
      file: {
        sourceName: 'long.png',
        blob: file,
        size: file.size,
        sourceHash: hash,
        hash,
        original: true,
      },
    });
    workerAt(0).emit({ type: 'done' });
    await pending;

    const task = getTask(taskId);
    expect(isTaskReadyToUpload(task)).toBe(true);
    const chapter = task.chapters[0];
    expect(
      chapter !== undefined ? resolveChapterOutputFiles(chapter, ContentType.Manga)[0]?.name : '',
    ).toBe('000001.png');
    expect(chapter?.title).toBe('原图章节');
  });

  it('漫画按章节文件夹自然排序，深层图片归入对应章节', async () => {
    const { store, workerAt, getTask } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget());
    const paths = ['合集/10/1.png', '合集/2/子目录/2.png', '合集/1/1.png', '合集/2/1.png'];
    const pending = store.getState().prepareTaskFiles(
      taskId,
      paths.map((name) => ({ name, file: new File(['x'], 'page.png') })),
    );
    for (const sourceName of paths) {
      workerAt(0).emit({
        type: 'manga-item',
        file: createMockMangaFile(sourceName),
      });
    }
    workerAt(0).emit({ type: 'done' });
    await pending;

    const task = getTask(taskId);
    expect(task.chapters.map((chapter) => chapter.title)).toEqual(['1', '2', '10']);
    expect(task.chapters.map((chapter) => chapter.files.map((file) => file.sourceName))).toEqual([
      ['合集/1/1.png'],
      ['合集/2/子目录/2.png', '合集/2/1.png'],
      ['合集/10/1.png'],
    ]);
  });

  it('签名按签发时间 60 秒判断过期，而不是按文件开始上传时间', async () => {
    let currentTime = 1_000_000;
    const getBatchCalls: Array<string | undefined> = [];
    const uploadedUrls: Array<string> = [];
    const { store, getTask } = createHarness({
      now: () => currentTime,
      api: {
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async (_id, chapter) => {
          getBatchCalls.push(chapter);
          if (chapter !== undefined) {
            return createBatchView('https://cos.test/new');
          }
          currentTime += 61_000;
          return createBatchView('https://cos.test/old');
        }),
      },
      uploadFile: vi.fn<typeof uploadWithProgress>(async (url) => {
        uploadedUrls.push(url);
      }),
    });

    const taskId = store.getState().openBatchImport(createWorkTarget());
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          prepared: true,
          status: 'review',
          chapters: [
            {
              clientId: 'c',
              title: '一',
              sourceName: '',
              sourceHash: '',
              files: [createMockMangaFile('1.png')],
            },
          ],
        },
      },
    }));

    await store.getState().startUpload(taskId);
    expect(uploadedUrls).toEqual(['https://cos.test/new']);
    expect(getBatchCalls).toContain('c');
    expect(getTask(taskId).chapters[0]?.completed).toBe(true);
  });

  it('双任务并发预处理与上传时严格遵守单执行槽 FIFO 排队', async () => {
    let activeBatches = 0;
    let peakBatches = 0;
    const uploadResolvers: Array<() => void> = [];

    const { store, workers, workerAt, getTask } = createHarness({
      api: {
        createBatch: vi.fn<UploadRunnerApi['createBatch']>(async ({ workId }) => ({
          id: `00000000-0000-4000-8000-00000000000${workId}`,
        })),
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async (id) =>
          createBatchView(`https://cos.test/${id}`, {
            id,
            chapters: [
              {
                clientId: id.endsWith('1') ? 'c1' : 'c2',
                title: '一',
                sortOrder: 1,
                targetChapterId: null,
                chapterId: null,
                files: [
                  {
                    name: '000001.webp',
                    size: 1,
                    uploaded: false,
                    url: `https://cos.test/${id}`,
                  },
                ],
              },
            ],
          }),
        ),
      },
      uploadFile: vi.fn<typeof uploadWithProgress>(async () => {
        activeBatches += 1;
        peakBatches = Math.max(peakBatches, activeBatches);
        await new Promise<void>((resolve) => {
          uploadResolvers.push(() => {
            activeBatches -= 1;
            resolve();
          });
        });
      }),
    });

    const taskA = store
      .getState()
      .openBatchImport(createWorkTarget({ workId: 1, workTitle: '作品A' }));
    const taskB = store
      .getState()
      .openBatchImport(createWorkTarget({ workId: 2, workTitle: '作品B' }));

    const prepA = store
      .getState()
      .prepareTaskFiles(taskA, [{ name: 'a.png', file: new File(['a'], 'a.png') }]);
    const prepB = store
      .getState()
      .prepareTaskFiles(taskB, [{ name: 'b.png', file: new File(['b'], 'b.png') }]);

    expect(workers).toHaveLength(1);
    expect(getTask(taskA).status).toBe('processing');
    expect(getTask(taskB).status).toBe('queued-processing');

    workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('a.png') });
    workerAt(0).emit({ type: 'done' });
    await prepA;

    await vi.waitFor(() => {
      expect(workers).toHaveLength(2);
      expect(getTask(taskB).status).toBe('processing');
    });
    expect(workerAt(0).terminated).toBe(true);

    workerAt(1).emit({ type: 'manga-item', file: createMockMangaFile('b.png') });
    workerAt(1).emit({ type: 'done' });
    await prepB;

    const firstChapterA = getTask(taskA).chapters[0];
    const firstChapterB = getTask(taskB).chapters[0];
    if (firstChapterA === undefined || firstChapterB === undefined) {
      throw new Error('expected prepared chapters');
    }
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskA]: {
          ...getTask(taskA),
          chapters: [{ ...firstChapterA, clientId: 'c1', title: '一' }],
        },
        [taskB]: {
          ...getTask(taskB),
          chapters: [{ ...firstChapterB, clientId: 'c2', title: '一' }],
        },
      },
    }));

    const upA = store.getState().startUpload(taskA);
    const upB = store.getState().startUpload(taskB);

    await vi.waitFor(() => {
      expect(uploadResolvers).toHaveLength(1);
    });
    expect(getTask(taskA).status).toBe('uploading');
    expect(getTask(taskB).status).toBe('queued-upload');
    expect(peakBatches).toBe(1);

    uploadResolvers[0]?.();
    await upA;

    await vi.waitFor(() => {
      expect(uploadResolvers).toHaveLength(2);
      expect(getTask(taskB).status).toBe('uploading');
    });
    expect(peakBatches).toBe(1);

    uploadResolvers[1]?.();
    await upB;
    expect(getTask(taskA).status).toBe('completed');
    expect(getTask(taskB).status).toBe('completed');
  });

  it.each([
    [UploadBatchStatus.Cancelled, '已取消'],
    [UploadBatchStatus.Expired, '已过期'],
  ])('远端批次返回 %s 时中止上传并给出清理恢复提示', async (batchStatus, expectedKeyword) => {
    const { store, getTask } = createHarness({
      api: {
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () =>
          createBatchView(null, { status: batchStatus }),
        ),
      },
    });

    const taskId = store.getState().openBatchImport(createWorkTarget());
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          prepared: true,
          status: 'review',
          chapters: [
            {
              clientId: 'c',
              title: '一',
              sourceName: '',
              sourceHash: '',
              files: [createMockMangaFile('1.png')],
            },
          ],
        },
      },
    }));

    await store.getState().startUpload(taskId);
    expect(getTask(taskId).status).toBe('failed');
    expect(getTask(taskId).error).toContain(expectedKeyword);
    expect(getTask(taskId).error).toContain('放弃恢复');
  });

  it('单章转正与全批完成瞬间立即回收 ObjectURL/Blob/File 并失效 4 组 Query 缓存', async () => {
    let urlSeq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      urlSeq += 1;
      return `blob:mem-${urlSeq}`;
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const { store, workerAt, getTask, blobRegistry, runner, invalidateSpy } = createHarness({
      api: {
        completeChapter: vi.fn<UploadRunnerApi['completeChapter']>(async () => ({
          chapterId: 77,
          pageCount: 1,
          wordCount: null,
        })),
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () => {
          const task = Object.values(store.getState().tasks)[0];
          const clientId = task?.chapters[0]?.clientId ?? 'c';
          return createBatchView('https://cos.test/ok', {
            chapters: [
              {
                clientId,
                title: '第 1 话',
                sortOrder: 1,
                targetChapterId: null,
                chapterId: null,
                files: [
                  { name: '000001.webp', size: 1, uploaded: false, url: 'https://cos.test/ok' },
                ],
              },
            ],
          });
        }),
      },
    });

    const taskId = store.getState().openBatchImport(createWorkTarget({ workId: 18 }));
    const prep = store
      .getState()
      .prepareTaskFiles(taskId, [{ name: '1.png', file: new File(['x'], '1.png') }]);
    const preparedFile = createMockMangaFile('1.png');
    workerAt(0).emit({ type: 'manga-item', file: preparedFile });
    workerAt(0).emit({ type: 'done' });
    await prep;

    store
      .getState()
      .updateChapterTitle(taskId, getTask(taskId).chapters[0]?.clientId ?? '', '第 1 话');
    const previewBlob = getTask(taskId).chapters[0]?.files[0]?.blob;
    if (previewBlob === null || previewBlob === undefined) {
      throw new Error('expected preview blob');
    }
    const previewUrl = blobRegistry.acquire(taskId, previewBlob);
    expect(blobRegistry.count(taskId)).toBe(1);
    expect(runner.getSourcesForTest(taskId)).toHaveLength(1);

    await store.getState().startUpload(taskId);

    const completedTask = getTask(taskId);
    expect(completedTask.status).toBe('completed');
    expect(completedTask.chapters[0]?.chapterId).toBe(77);
    expect(completedTask.chapters[0]?.pageCount).toBe(1);
    expect(completedTask.chapters[0]?.files[0]?.blob).toBeNull();
    expect(completedTask.chapters[0]?.files[0]?.size).toBe(1);
    expect(revokeSpy).toHaveBeenCalledWith(previewUrl);
    expect(blobRegistry.count(taskId)).toBe(0);
    expect(runner.getSourcesForTest(taskId)).toHaveLength(0);

    const invalidatedKeys = invalidateSpy.mock.calls.map(([filters]) =>
      JSON.stringify(filters?.queryKey),
    );
    expect(invalidatedKeys).toContain(
      JSON.stringify(orpc.admin.chapters.list.key({ input: { params: { workId: 18 } } })),
    );
    expect(invalidatedKeys).toContain(
      JSON.stringify(orpc.admin.works.get.key({ input: { params: { id: 18 } } })),
    );
    expect(invalidatedKeys).toContain(JSON.stringify(orpc.admin.works.list.key()));
    expect(invalidatedKeys).toContain(JSON.stringify(orpc.admin.analytics.pulse.key()));
  });

  it('discardTask 调用 cancel 接口并清除 moelian:admin:upload-recovery 恢复键', async () => {
    const cancelBatch = vi.fn<UploadRunnerApi['cancelBatch']>(async () => ({ cancelled: true }));
    const key = buildUploadRecoveryKey(5, ContentType.Manga);
    localStorage.setItem(
      key,
      JSON.stringify({
        requestId: 'req-discard',
        batchId: null,
        contentType: 'Manga',
        chapters: [],
      }),
    );

    const { store, getTask } = createHarness({ api: { cancelBatch } });
    const taskId = store.getState().openBatchImport(createWorkTarget({ workId: 5 }));
    expect(getTask(taskId).recovery?.requestId).toBe('req-discard');

    const ok = await store.getState().discardTask(taskId);
    expect(ok).toBe(true);
    expect(cancelBatch).toHaveBeenCalledWith({ workId: 5, requestId: 'req-discard' });
    expect(localStorage.getItem(key)).toBeNull();
    expect(getTask(taskId).recovery).toBeNull();
    expect(getTask(taskId).status).toBe('idle');
  });

  it('恢复记录损坏时自动清理 localStorage，并按 ownerId 隔离不同管理员记录', () => {
    const key = buildUploadRecoveryKey(33, ContentType.Manga);
    localStorage.setItem(key, '{bad-json');
    const corrupted = readUploadRecovery(key, 1);
    expect(corrupted).toEqual({ record: null, corrupted: true });
    expect(localStorage.getItem(key)).toBeNull();

    const validRecord = UploadRecoveryRecordSchema.parse({
      ownerId: 10,
      requestId: 'req-owner-10',
      batchId: 'batch-10',
      contentType: ContentType.Manga,
      chapters: [],
    });
    localStorage.setItem(key, JSON.stringify(validRecord));

    expect(readUploadRecovery(key, 20)).toEqual({ record: null, corrupted: false });
    expect(localStorage.getItem(key)).not.toBeNull();
    expect(readUploadRecovery(key, 10)).toEqual({ record: validRecord, corrupted: false });
  });

  it('取消并立即重启同一任务上传时不破坏单执行槽且重启后的任务仍可被取消', async () => {
    let secondStartedResolve: (() => void) | undefined;
    const secondStarted = new Promise<void>((resolve) => {
      secondStartedResolve = resolve;
    });
    let callCount = 0;

    const uploadFile = vi.fn<typeof uploadWithProgress>((_url, _blob, signal) => {
      callCount += 1;
      const current = callCount;
      if (current === 2) {
        secondStartedResolve?.();
      }
      return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('已取消', 'AbortError'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            reject(new DOMException('已取消', 'AbortError'));
          },
          { once: true },
        );
        if (current >= 3) {
          resolve();
        }
      });
    });

    const { store, getTask } = createHarness({
      uploadFile,
      api: {
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () =>
          createBatchView('https://cos.test/a', {
            chapters: [
              {
                clientId: 'c1',
                title: '第一话',
                sortOrder: 1,
                targetChapterId: null,
                chapterId: null,
                files: [
                  { name: '000001.webp', size: 1, uploaded: false, url: 'https://cos.test/a' },
                ],
              },
            ],
          }),
        ),
      },
    });

    const taskA = store.getState().openBatchImport(createWorkTarget({ workId: 41 }));
    const taskB = store.getState().openBatchImport(createWorkTarget({ workId: 42 }));
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskA]: {
          ...getTask(taskA),
          status: 'review',
          prepared: true,
          chapters: [
            {
              clientId: 'c1',
              title: '第一话',
              sourceName: '',
              sourceHash: '',
              files: [createMockMangaFile('1.png')],
            },
          ],
        },
        [taskB]: {
          ...getTask(taskB),
          status: 'review',
          prepared: true,
          chapters: [
            {
              clientId: 'c1',
              title: '第一话',
              sourceName: '',
              sourceHash: '',
              files: [createMockMangaFile('1.png')],
            },
          ],
        },
      },
    }));

    const firstRun = store.getState().startUpload(taskA);
    await vi.waitFor(() => {
      expect(uploadFile).toHaveBeenCalledTimes(1);
    });

    store.getState().cancelTask(taskA);
    const secondRun = store.getState().startUpload(taskA);
    await firstRun;
    await secondStarted;

    const queuedRun = store.getState().startUpload(taskB);
    expect(getTask(taskA).status).toBe('uploading');
    expect(getTask(taskB).status).toBe('queued-upload');
    expect(uploadFile).toHaveBeenCalledTimes(2);

    store.getState().cancelTask(taskA);
    await secondRun;
    await queuedRun;

    expect(getTask(taskA).status).toBe('review');
    expect(getTask(taskB).status).toBe('completed');
  });

  it('首次转码中途取消会释放半成品 Blob 并回退到 idle 态，避免界面死胡同', async () => {
    const revokeSpy = vi.fn<(url: string) => void>();
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn<() => string>(() => 'blob:partial-page'),
      revokeObjectURL: revokeSpy,
    });

    const { store, workerAt, getTask, runner } = createHarness();
    const taskId = store.getState().openBatchImport(createWorkTarget({ workId: 43 }));
    const pending = store.getState().prepareTaskFiles(taskId, [
      { name: 'ch1/1.png', file: new File(['a'], '1.png') },
      { name: 'ch1/2.png', file: new File(['b'], '2.png') },
    ]);

    workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('ch1/1.png') });
    await vi.waitFor(() => {
      expect(getTask(taskId).chapters[0]?.files).toHaveLength(1);
    });

    store.getState().cancelTask(taskId);
    await pending;

    expect(workerAt(0).terminated).toBe(true);
    expect(revokeSpy).toHaveBeenCalledWith('blob:partial-page');
    expect(getTask(taskId).status).toBe('idle');
    expect(getTask(taskId).chapters).toHaveLength(0);
    expect(runner.getSourcesForTest(taskId)).toHaveLength(0);
  });

  it('60 秒续签遇到 410 UPLOAD_BATCH_EXPIRED 或 Cancelled 时立即中止，不触发 3 次重试', async () => {
    let clock = 1000;
    let getBatchCalls = 0;
    const getBatch = vi.fn<UploadRunnerApi['getBatch']>(async (_id, chapter) => {
      getBatchCalls += 1;
      if (chapter !== undefined) {
        throw createORPCErrorFromJson({
          defined: true,
          code: 'UPLOAD_BATCH_EXPIRED',
          message: '上传批次已过期',
          data: undefined,
        });
      }
      return createBatchView('https://cos.test/1', {
        chapters: [
          {
            clientId: 'c-exp',
            title: '第一话',
            sortOrder: 1,
            targetChapterId: null,
            chapterId: null,
            files: [{ name: '000001.webp', size: 1, uploaded: false, url: 'https://cos.test/1' }],
          },
        ],
      });
    });

    const { store, getTask } = createHarness({
      now: () => clock,
      api: { getBatch },
      uploadFile: vi.fn<typeof uploadWithProgress>(async () => {
        clock += 70_000;
        throw new Error('transient');
      }),
    });

    const taskId = store.getState().openBatchImport(createWorkTarget({ workId: 44 }));
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          status: 'review',
          prepared: true,
          chapters: [
            {
              clientId: 'c-exp',
              title: '第一话',
              sourceName: '',
              sourceHash: '',
              files: [createMockMangaFile('1.png')],
            },
          ],
        },
      },
    }));

    await store.getState().startUpload(taskId);

    expect(getBatchCalls).toBe(2);
    expect(getTask(taskId).status).toBe('failed');
    expect(getTask(taskId).error).toBe('上传批次已过期，请放弃恢复后重新导入');
  });

  it('多章漫画第 1 章失败后单独重试第 2 章会正常调用 completeChapter 且单章转正立即释放原始 File', async () => {
    const completeChapter = vi.fn<UploadRunnerApi['completeChapter']>(async (_id, clientId) => ({
      chapterId: clientId === 'ch2' ? 202 : 201,
      pageCount: 1,
      wordCount: null,
    }));
    const { store, workerAt, getTask, runner } = createHarness({
      api: {
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () =>
          createBatchView('https://cos.test/p', {
            chapters: [
              {
                clientId: 'ch1',
                title: '第一话',
                sortOrder: 1,
                targetChapterId: null,
                chapterId: null,
                files: [
                  { name: '000001.webp', size: 1, uploaded: false, url: 'https://cos.test/p1' },
                ],
              },
              {
                clientId: 'ch2',
                title: '第二话',
                sortOrder: 2,
                targetChapterId: null,
                chapterId: null,
                files: [
                  { name: '000001.webp', size: 1, uploaded: false, url: 'https://cos.test/p2' },
                ],
              },
            ],
          }),
        ),
        completeChapter,
      },
    });

    const taskId = store.getState().openBatchImport(createWorkTarget({ workId: 45 }));
    const prep = store.getState().prepareTaskFiles(taskId, [
      { name: 'ch1/1.png', file: new File(['a'], '1.png') },
      { name: 'ch2/1.png', file: new File(['b'], '1.png') },
    ]);
    workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('ch1/1.png') });
    workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('ch2/1.png') });
    workerAt(0).emit({ type: 'done' });
    await prep;

    store.setState((state) => {
      const current = getTask(taskId);
      const [first, second] = current.chapters;
      if (first === undefined || second === undefined) {
        return state;
      }
      return {
        tasks: {
          ...state.tasks,
          [taskId]: {
            ...current,
            chapters: [
              { ...first, clientId: 'ch1', title: '第一话', uploadError: '首章失败' },
              { ...second, clientId: 'ch2', title: '第二话' },
            ],
            recovery: {
              requestId: 'req-multi',
              batchId: '00000000-0000-4000-8000-000000000001',
              contentType: ContentType.Manga,
              chapters: [],
            },
          },
        },
      };
    });

    await store.getState().retryUploadFile(taskId, 'ch2');

    expect(completeChapter).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      'ch2',
      expect.any(AbortSignal),
    );
    const ch2 = getTask(taskId).chapters.find((item) => item.clientId === 'ch2');
    expect(ch2?.completed).toBe(true);
    expect(ch2?.files[0]?.blob).toBeNull();
    expect(ch2?.files[0]?.previewUrl).toBeNull();
    expect(runner.getSourcesForTest(taskId).map((source) => source.name)).toEqual(['ch1/1.png']);
  });

  it('替换已发布章节完成后自动标记 published 为 true，不计入胶囊待发布数量', async () => {
    const { store, getTask } = createHarness({
      api: {
        getBatch: vi.fn<UploadRunnerApi['getBatch']>(async () =>
          createBatchView('https://cos.test/r', {
            chapters: [
              {
                clientId: 'rep-1',
                title: '已发首话',
                sortOrder: 1,
                targetChapterId: 99,
                chapterId: null,
                files: [
                  { name: '000001.webp', size: 1, uploaded: false, url: 'https://cos.test/r' },
                ],
              },
            ],
          }),
        ),
        completeChapter: vi.fn<UploadRunnerApi['completeChapter']>(async () => ({
          chapterId: 99,
          pageCount: 1,
          wordCount: null,
        })),
      },
    });

    const taskId = store
      .getState()
      .openChapterReplace(createWorkTarget({ workId: 46, workStatus: PublishStatus.Published }), {
        id: 99,
        title: '已发首话',
        status: PublishStatus.Published,
      });
    store.setState((state) => ({
      tasks: {
        ...state.tasks,
        [taskId]: {
          ...getTask(taskId),
          status: 'review',
          prepared: true,
          chapters: [
            {
              clientId: 'rep-1',
              title: '已发首话',
              sourceName: '',
              sourceHash: '',
              files: [createMockMangaFile('1.png')],
            },
          ],
        },
      },
    }));

    await store.getState().startUpload(taskId);

    expect(getTask(taskId).status).toBe('completed');
    expect(getTask(taskId).chapters[0]?.published).toBe(true);
    const summary = selectCapsuleSummary(store.getState());
    expect(summary.readyToPublishChapterCount).toBe(0);
    expect(summary.mode).toBe('idle');
  });

  it('discardTask 在 cancelBatch 在途若发生取消重选，旧响应不会误清后续新任务', async () => {
    let resolveCancel: (() => void) | undefined;
    const cancelBatch = vi.fn<UploadRunnerApi['cancelBatch']>(
      () =>
        new Promise((resolve) => {
          resolveCancel = () => resolve({ cancelled: true });
        }),
    );
    const { store, workerAt, getTask } = createHarness({ api: { cancelBatch } });
    const key = buildUploadRecoveryKey(47, ContentType.Manga);
    localStorage.setItem(
      key,
      JSON.stringify({
        requestId: 'req-race',
        batchId: null,
        contentType: 'Manga',
        chapters: [],
      }),
    );

    const taskId = store.getState().openBatchImport(createWorkTarget({ workId: 47 }));
    const discardPromise = store.getState().discardTask(taskId);
    await vi.waitFor(() => {
      expect(cancelBatch).toHaveBeenCalledTimes(1);
    });

    store.getState().cancelTask(taskId);
    const newPrepare = store
      .getState()
      .prepareTaskFiles(taskId, [{ name: 'fresh/1.png', file: new File(['n'], '1.png') }], {
        restore: false,
      });
    workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('fresh/1.png') });
    workerAt(0).emit({ type: 'done' });
    await newPrepare;

    resolveCancel?.();
    const discarded = await discardPromise;

    expect(discarded).toBe(false);
    expect(getTask(taskId).status).toBe('review');
    expect(getTask(taskId).chapters).toHaveLength(1);
  });

  it('resetSession 终止活动 Worker、中止上传、回收 ObjectURL 并清空内存托盘但保留 localStorage', async () => {
    const revokeSpy = vi.fn<(url: string) => void>();
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn<() => string>(() => 'blob:session-url'),
      revokeObjectURL: revokeSpy,
    });

    const key = buildUploadRecoveryKey(48, ContentType.Manga);
    localStorage.setItem(
      key,
      JSON.stringify({
        ownerId: 1,
        requestId: 'req-keep',
        batchId: 'b-keep',
        contentType: 'Manga',
        chapters: [],
      }),
    );

    const { store, workerAt, getTask } = createHarness({ getOwnerId: () => 1 });
    const taskId = store.getState().openBatchImport(createWorkTarget({ workId: 48 }));
    const pending = store
      .getState()
      .prepareTaskFiles(taskId, [{ name: '1.png', file: new File(['a'], '1.png') }], {
        restore: false,
      });
    workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('1.png') });
    await vi.waitFor(() => {
      expect(getTask(taskId).chapters[0]?.files).toHaveLength(1);
    });

    store.getState().resetSession();
    await pending;

    expect(workerAt(0).terminated).toBe(true);
    expect(revokeSpy).toHaveBeenCalledWith('blob:session-url');
    expect(store.getState().taskOrder).toHaveLength(0);
    expect(localStorage.getItem(key)).not.toBeNull();
  });

  it('useUploadBeforeUnloadGuard 在活跃传输态拦截 beforeunload，完成后自动放行', () => {
    render(createElement(GuardProbe));

    const idleEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(idleEvent);
    expect(idleEvent.defaultPrevented).toBe(false);

    const taskId = useUploadCenterStore.getState().openBatchImport(createWorkTarget());
    act(() => {
      useUploadCenterStore.setState((state) => {
        const current = state.tasks[taskId];
        if (current === undefined) {
          return state;
        }
        return {
          tasks: {
            ...state.tasks,
            [taskId]: { ...current, status: 'uploading' },
          },
        };
      });
    });

    const activeEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(activeEvent);
    expect(activeEvent.defaultPrevented).toBe(true);

    act(() => {
      useUploadCenterStore.setState((state) => {
        const current = state.tasks[taskId];
        if (current === undefined) {
          return state;
        }
        return {
          tasks: {
            ...state.tasks,
            [taskId]: { ...current, status: 'completed' },
          },
        };
      });
    });

    const completedEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(completedEvent);
    expect(completedEvent.defaultPrevented).toBe(false);
  });
});
