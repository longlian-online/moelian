// @vitest-environment happy-dom
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { createApp, h, reactive } from 'vue';

import { useChapterImport } from '~/composables/useChapterImport';
import type { WorkerResponse } from '~/shared/types/upload-worker';
import { digestBlob } from '~/utils/upload/import';
import { uploadWithProgress } from '~/utils/upload/transfer';

const { originalFetchDescriptor } = vi.hoisted(() => {
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, '$fetch');
  // Nuxt 4.6 的 #build/fetch 会在静态导入阶段捕获 globalThis.$fetch；
  // 先定义动态转发函数，保证各用例后续通过 vi.stubGlobal('$fetch', ...) 仍能拦截请求。
  const forwardFetch = (...args: Array<unknown>): Promise<unknown> => {
    const current: unknown = globalThis.$fetch;
    if (typeof current !== 'function' || Object.is(current, forwardFetch)) {
      return Promise.reject(new Error('$fetch mock is not configured for this test'));
    }
    return Promise.resolve(Reflect.apply(current, globalThis, args));
  };
  Object.defineProperty(globalThis, '$fetch', {
    value: forwardFetch,
    writable: true,
    configurable: true,
  });
  return { originalFetchDescriptor: previousDescriptor };
});

vi.mock('~/utils/upload/transfer', () => ({
  uploadWithProgress: vi.fn<typeof uploadWithProgress>(),
}));
const createMockMangaFile = (sourceName: string, error?: string, content = 'x') => ({
  sourceName,
  error,
  blob: new Blob([content]),
  hash: sourceName,
  sourceHash: 's',
});
const createBatchView = (url: string) => ({
  code: 0,
  data: {
    id: 'batch',
    status: 'Pending',
    chapters: [
      {
        clientId: 'c',
        title: '一',
        chapterId: null,
        files: [{ name: '000001.webp', size: 1, uploaded: false, url }],
      },
    ],
  },
});
const workers: Array<TestWorker> = [];
class TestWorker {
  private messageListeners: Array<(event: { data: WorkerResponse }) => void> = [];
  private errorListeners: Array<() => void> = [];
  terminated = false;
  sent: { sources: Array<unknown>; originalSources?: Array<string> } | null = null;
  constructor() {
    workers.push(this);
  }
  addEventListener(type: string, listener: (event: { data: WorkerResponse }) => void) {
    if (type === 'message') this.messageListeners.push(listener);
    else if (type === 'error') this.errorListeners.push(listener as () => void);
  }
  postMessage(message: { sources: Array<unknown>; originalSources?: Array<string> }) {
    structuredClone(message.sources);
    this.sent = message;
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: WorkerResponse) {
    this.messageListeners.forEach((listener) => listener({ data }));
  }
}
const mounts: Array<ReturnType<typeof createApp>> = [];
const workerAt = (index: number): TestWorker => {
  const worker = workers[index];
  if (!worker) throw new Error(`missing worker at ${index}`);
  return worker;
};
const chapterAt = (importer: ReturnType<typeof useChapterImport>, index: number) => {
  const chapter = importer.chapters.value[index];
  if (!chapter) throw new Error(`missing chapter at ${index}`);
  return chapter;
};
const setup = (
  target?: { id: number; title: string },
  contentType: 'Manga' | 'Novel' = 'Manga',
) => {
  localStorage.clear();
  workers.length = 0;
  vi.stubGlobal('Worker', TestWorker);
  let importer: ReturnType<typeof useChapterImport> | undefined;
  const app = createApp({
    setup() {
      importer = useChapterImport(1, contentType, target);
      return () => h('div');
    },
  });
  app.mount(document.createElement('div'));
  mounts.push(app);
  if (!importer) throw new Error('failed to initialize importer');
  return importer;
};
afterEach(() => {
  mounts.splice(0).forEach((a) => a.unmount());
  vi.unstubAllGlobals();
});

afterAll(() => {
  if (originalFetchDescriptor) {
    Object.defineProperty(globalThis, '$fetch', originalFetchDescriptor);
    return;
  }
  Reflect.deleteProperty(globalThis, '$fetch');
});
it('取消后旧Worker晚到的完成消息不能终止新处理任务', async () => {
  const importer = setup();
  const sources = [{ name: '1.png', file: new File(['a'], '1.png') }];
  const first = importer.prepare(sources);
  workerAt(0).emit({ type: 'done' });
  importer.cancel();
  const second = importer.prepare(sources);
  await Promise.resolve();
  await Promise.resolve();
  expect(workerAt(1).terminated).toBe(false);
  expect(importer.busy.value).toBe(true);
  workerAt(1).emit({ type: 'done' });
  await Promise.all([first, second]);
});
it('签名过期重试会查询新地址，不持续使用过期签名', async () => {
  const importer = setup();
  const blob = new Blob(['a'], { type: 'image/webp' });
  importer.prepared.value = true;
  importer.chapters.value = [
    {
      clientId: 'c',
      title: '一',
      sourceName: '',
      sourceHash: '',
      files: [{ sourceName: '1.png', sourceHash: 'hash', hash: 'hash', blob }],
    },
  ];
  let reads = 0;
  const api = vi.fn<(path: string) => Promise<unknown>>(async (path) => {
    if (path === '/api/admin/upload-batches') return { code: 0, data: { id: 'batch' } };
    if (path.endsWith('/complete')) return { code: 0, data: { chapterId: 1 } };
    reads++;
    return {
      code: 0,
      data: {
        id: 'batch',
        status: 'Pending',
        chapters: [
          {
            clientId: 'c',
            title: '一',
            chapterId: null,
            files: [
              {
                name: '000001.webp',
                size: 1,
                uploaded: false,
                url: reads === 1 ? 'https://cos.test/old' : 'https://cos.test/new',
              },
            ],
          },
        ],
      },
    };
  });
  vi.stubGlobal('$fetch', api);
  const uploaded: Array<string> = [];
  vi.mocked(uploadWithProgress).mockImplementation(async (url, _blob, _signal, onProgress) => {
    uploaded.push(url);
    onProgress(50);
    if (!url.endsWith('/new')) throw new Error('签名过期');
  });
  await importer.upload();
  expect(chapterAt(importer, 0).completed).toBe(true);
  expect(uploaded).toEqual(['https://cos.test/old', 'https://cos.test/new']);
});

it('从Vue响应式选择列表传给Worker时只发送可克隆的普通对象', async () => {
  const importer = setup();
  const sources = reactive([{ name: '1.png', file: new File(['a'], '1.png') }]);
  const pending = importer.prepare(sources).catch((error: unknown) => error);
  workerAt(0).emit({ type: 'done' });
  expect(await pending).toBeUndefined();
});

it('恢复小说时允许重新选择已从预览移除的原文档', async () => {
  localStorage.clear();
  workers.length = 0;
  vi.stubGlobal('Worker', TestWorker);
  const indexBlob = new Blob([JSON.stringify([{ type: 'text', content: 'A' }])], {
    type: 'application/json',
  });
  const indexHash = await digestBlob(indexBlob);
  localStorage.setItem(
    'moelian:chapter-import:2:Novel',
    JSON.stringify({
      requestId: 'r',
      batchId: 'b',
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
  let importer: ReturnType<typeof useChapterImport> | undefined;
  const app = createApp({
    setup() {
      importer = useChapterImport(2, 'Novel');
      return () => h('div');
    },
  });
  app.mount(document.createElement('div'));
  mounts.push(app);
  if (!importer) throw new Error('failed to initialize importer');
  const pending = importer.prepare([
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
  expect(importer.error.value).toBe('');
  expect(importer.prepared.value).toBe(true);
  expect(importer.chapters.value.map((c) => c.title)).toEqual(['A']);
});

it('替换入口提交原章节ID，而不是创建重名新章节', async () => {
  const importer = setup({ id: 42, title: '原章节' });
  importer.prepared.value = true;
  importer.chapters.value = [
    {
      clientId: 'c',
      title: '原章节',
      sourceName: '',
      sourceHash: '',
      files: [
        {
          sourceName: '1.png',
          sourceHash: 'h',
          hash: 'h',
          blob: new Blob(['a'], { type: 'image/webp' }),
        },
      ],
    },
  ];
  const api = vi.fn<
    (
      path: string,
      options?: { body?: { chapters: Array<{ chapterId?: number }> } },
    ) => Promise<unknown>
  >(async (path) =>
    path === '/api/admin/upload-batches'
      ? { code: 0, data: { id: 'batch' } }
      : {
          code: 0,
          data: {
            id: 'batch',
            status: 'Completed',
            chapters: [
              {
                clientId: 'c',
                title: '原章节',
                chapterId: 42,
                files: [{ name: '000001.webp', size: 1, uploaded: true, url: null }],
              },
            ],
          },
        },
  );
  vi.stubGlobal('$fetch', api);
  await importer.upload();
  expect(api.mock.calls[0]?.[1]?.body?.chapters[0]?.chapterId).toBe(42);
  expect(chapterAt(importer, 0).chapterId).toBe(42);
});
it('上下移动更新可见队列，上传文件名随确认后的顺序生成', () => {
  const importer = setup();
  const files = ['1.png', '2.png', '10.png'].map((sourceName) => ({
    sourceName,
    blob: new Blob(['a']),
    hash: sourceName,
    sourceHash: 's',
  }));
  importer.chapters.value = [
    { clientId: 'c', title: '第一话', sourceName: 'x', sourceHash: 's', files },
  ];
  const chapter = chapterAt(importer, 0);
  importer.moveFile(chapter, 0, 1);
  expect(chapter.files.map((file) => file.sourceName)).toEqual(['2.png', '1.png', '10.png']);
  importer.moveFile(chapter, 2, -1);
  expect(chapter.files.map((file) => file.sourceName)).toEqual(['2.png', '10.png', '1.png']);
});

it('单文件处理重试只处理目标文件，并保留标题和手动页序', async () => {
  const importer = setup();
  importer.chapters.value = [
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
  const visible = importer.chapters.value;
  const pending = importer.retryProcessing('2.png');
  expect(importer.chapters.value).toBe(visible);
  expect(chapterAt(importer, 0).files).toHaveLength(3);
  expect(workerAt(0).sent?.sources).toHaveLength(1);
  workerAt(0).emit({ type: 'manga-item', file: createMockMangaFile('2.png') });
  workerAt(0).emit({ type: 'done' });
  await pending;
  const chapter = chapterAt(importer, 0);
  expect(chapter.title).toBe('自定义标题');
  expect(chapter.files.map((file) => file.sourceName)).toEqual(['3.png', '1.png', '2.png']);
  expect(chapter.files[0]?.error).toBe('失败');
  expect(chapter.files[2]?.error).toBeUndefined();
});
it('单文件上传重试不会补传其他失败项，也不会提前确认章节', async () => {
  const importer = setup();
  importer.prepared.value = true;
  importer.chapters.value = [
    {
      clientId: 'c',
      title: '章节',
      sourceName: 'x',
      sourceHash: 's',
      files: ['a', 'b'].map((sourceName) => ({
        sourceName,
        blob: new Blob(['x']),
        hash: sourceName,
        sourceHash: 's',
      })),
    },
  ];
  importer.fileStates['c:000002.webp'] = {
    state: 'Failed',
    error: '第二个失败',
  };
  const api = vi.fn<(url: string, options?: unknown) => Promise<unknown>>(async (url) => {
    if (url === '/api/admin/upload-batches') return { code: 0, data: { id: 'batch' } };
    return {
      code: 0,
      data: {
        id: 'batch',
        status: 'Pending',
        chapters: [
          {
            clientId: 'c',
            title: '章节',
            chapterId: null,
            files: [
              {
                name: '000001.webp',
                size: 1,
                uploaded: false,
                url: 'https://cos.test/one',
              },
              {
                name: '000002.webp',
                size: 1,
                uploaded: false,
                url: 'https://cos.test/two',
              },
            ],
          },
        ],
      },
    };
  });
  vi.stubGlobal('$fetch', api);
  const upload = vi.mocked(uploadWithProgress).mockReset().mockResolvedValue();
  await importer.retryUploadFile(chapterAt(importer, 0), 0);
  expect(upload).toHaveBeenCalledTimes(1);
  expect(upload.mock.calls[0]?.[0]).toBe('https://cos.test/one');
  expect(importer.fileStates['c:000001.webp']?.state).toBe('Uploaded');
  expect(importer.fileStates['c:000002.webp'].state).toBe('Failed');
  expect(chapterAt(importer, 0).completed).not.toBe(true);
  expect(api.mock.calls.some(([url]) => url.endsWith('/complete'))).toBe(false);
});
it('替换失败图片使用新文件并保留章节标题和原位置', async () => {
  const importer = setup();
  importer.chapters.value = [
    {
      clientId: 'c',
      title: '自定义',
      sourceName: '',
      sourceHash: 's',
      files: [
        createMockMangaFile('folder/a.png', undefined, 'old'),
        createMockMangaFile('folder/b.png', '尺寸超限', 'old'),
      ],
    },
  ];
  importer.sources.value = ['a', 'b'].map((name) => ({
    name: `folder/${name}.png`,
    file: new File(['old'], `${name}.png`),
  }));
  const file = new File(['new'], 'fixed.png');
  const pending = importer.replaceSource(chapterAt(importer, 0), 1, file);
  await Promise.resolve();
  expect(workerAt(0).sent?.sources).toEqual([{ name: 'folder/fixed.png', file }]);
  workerAt(0).emit({
    type: 'manga-item',
    file: createMockMangaFile('folder/fixed.png', undefined, 'old'),
  });
  workerAt(0).emit({ type: 'done' });
  await pending;
  const chapter = chapterAt(importer, 0);
  expect(chapter.title).toBe('自定义');
  expect(chapter.files.map((item) => item.sourceName)).toEqual([
    'folder/a.png',
    'folder/fixed.png',
  ]);
  expect(importer.sources.value[1]?.file).toBe(file);
  expect(importer.canUpload.value).toBe(true);
});

it('替换已开始上传的文档会取消旧批次，新批次不包含已完成章节', async () => {
  const importer = setup(undefined, 'Novel');
  const blob = new Blob(['[{"type":"text","content":"done"}]']);
  const done = {
    clientId: 'done',
    title: '已完成',
    sourceName: 'done.docx',
    sourceHash: 's',
    completed: true,
    chapterId: 9,
    files: [{ sourceName: 'index.json', blob, hash: 'h', sourceHash: 's' }],
  };
  importer.chapters.value = [
    done,
    {
      clientId: 'pending',
      title: '保留标题',
      sourceName: 'bad.docx',
      sourceHash: 'b',
      error: '损坏文档',
      files: [],
    },
  ];
  importer.sources.value = ['done.docx', 'bad.docx'].map((name) => ({
    name,
    file: new File(['old'], name),
  }));
  importer.recovery.value = {
    requestId: 'old',
    batchId: 'old-batch',
    contentType: 'Novel',
    chapters: [],
  };
  const api = vi.fn<(url: string, options?: unknown) => Promise<unknown>>(async (url) => {
    if (url.endsWith('/cancel')) return { code: 0, data: {} };
    if (url === '/api/admin/upload-batches') return { code: 0, data: { id: 'new-batch' } };
    if (url.endsWith('/complete')) return { code: 0, data: { chapterId: 10 } };
    const chapter = chapterAt(importer, 1);
    return {
      code: 0,
      data: {
        id: 'new-batch',
        status: 'Pending',
        chapters: [
          {
            clientId: 'pending',
            title: chapter.title,
            chapterId: chapter.completed ? 10 : null,
            files: importer.filesFor(chapter).map((file) => ({
              name: file.name,
              size: file.blob.size,
              uploaded: false,
              url: 'https://cos.test/new',
            })),
          },
        ],
      },
    };
  });
  vi.stubGlobal('$fetch', api);
  const pending = importer.replaceSource(
    chapterAt(importer, 1),
    undefined,
    new File(['fixed'], 'fixed.docx'),
  );
  for (let i = 0; i < 10 && !workers.length; i++) await Promise.resolve();
  expect(api.mock.calls.some(([url]) => url === '/api/admin/upload-batches/cancel')).toBe(true);
  workerAt(0).emit({
    type: 'novel-item',
    sourceName: 'fixed.docx',
    sourceHash: 'new-hash',
    html: '<p>修正正文</p>',
    images: [],
  });
  workerAt(0).emit({ type: 'done' });
  await pending;
  expect(importer.chapters.value.map((chapter) => chapter.title)).toEqual(['已完成', '保留标题']);
  expect(chapterAt(importer, 0).completed).toBe(true);
  expect(importer.recovery.value).toBeNull();
  const upload = vi.mocked(uploadWithProgress).mockReset().mockResolvedValue();
  await importer.upload();
  expect(upload).toHaveBeenCalledTimes(1);
  const createCall = api.mock.calls.find(([url]) => url === '/api/admin/upload-batches');
  expect(createCall?.[1]).toMatchObject({
    body: { chapters: [{ clientId: 'pending' }] },
  });
  expect(chapterAt(importer, 1).completed).toBe(true);
});

it('原图替换在处理期间保留列表，并按原格式命名上传文件', async () => {
  const importer = setup();
  const blob = new Blob(['old']);
  importer.chapters.value = [
    {
      clientId: 'c',
      title: '保留标题',
      sourceName: '',
      sourceHash: 's',
      files: [
        {
          sourceName: 'bad.png',
          blob,
          hash: '',
          sourceHash: 's',
          error: '尺寸超限',
        },
      ],
    },
  ];
  importer.sources.value = [{ name: 'bad.png', file: new File(['old'], 'bad.png') }];
  const visible = importer.chapters.value;
  const file = new File(['original'], 'fixed.png', { type: 'image/png' });
  const pending = importer.replaceSource(chapterAt(importer, 0), 0, file, true);
  await Promise.resolve();
  expect(importer.chapters.value).toBe(visible);
  expect(workerAt(0).sent?.originalSources).toContain('fixed.png');
  workerAt(0).emit({
    type: 'manga-item',
    file: {
      sourceName: 'fixed.png',
      blob: file,
      hash: 'new',
      sourceHash: 'new',
      original: true,
    },
  });
  workerAt(0).emit({ type: 'done' });
  await pending;
  const chapter = chapterAt(importer, 0);
  expect(chapter.title).toBe('保留标题');
  expect(importer.filesFor(chapter)[0]?.name).toBe('000001.png');
  expect(chapter.files[0]?.blob.size).toBe(file.size);
});

it('刷新恢复原图批次时重新选择的文件仍按原图处理', async () => {
  const importer = setup();
  const file = new File(['original'], 'long.png', { type: 'image/png' });
  const hash = await digestBlob(file);
  importer.recovery.value = {
    requestId: 'raw',
    batchId: 'batch',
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
  };
  const pending = importer.prepare([{ name: 'long.png', file }]);
  expect(workerAt(0).sent?.originalSources).toContain('long.png');
  workerAt(0).emit({
    type: 'manga-item',
    file: {
      sourceName: 'long.png',
      blob: file,
      sourceHash: hash,
      hash,
      original: true,
    },
  });
  workerAt(0).emit({ type: 'done' });
  await pending;
  expect(importer.canUpload.value).toBe(true);
  const chapter = chapterAt(importer, 0);
  expect(importer.filesFor(chapter)[0]?.name).toBe('000001.png');
  expect(chapter.title).toBe('原图章节');
});

it('漫画按章节文件夹自然排序，深层图片归入对应章节', async () => {
  const importer = setup();
  const paths = ['合集/10/1.png', '合集/2/子目录/2.png', '合集/1/1.png', '合集/2/1.png'];
  const pending = importer.prepare(
    paths.map((name) => ({ name, file: new File(['x'], 'page.png') })),
  );
  for (const sourceName of paths) {
    workerAt(0).emit({
      type: 'manga-item',
      file: {
        sourceName,
        blob: new Blob(['x']),
        hash: sourceName,
        sourceHash: 's',
      },
    });
  }
  workerAt(0).emit({ type: 'done' });
  await pending;
  expect(importer.chapters.value.map((chapter) => chapter.title)).toEqual(['1', '2', '10']);
  expect(
    importer.chapters.value.map((chapter) => chapter.files.map((file) => file.sourceName)),
  ).toEqual([['合集/1/1.png'], ['合集/2/子目录/2.png', '合集/2/1.png'], ['合集/10/1.png']]);
});

it('签名按签发时间判断过期，而不是按文件开始上传时间', async () => {
  const importer = setup();
  importer.prepared.value = true;
  importer.chapters.value = [
    {
      clientId: 'c',
      title: '一',
      sourceName: '',
      sourceHash: '',
      files: [
        {
          sourceName: '1.png',
          sourceHash: 'h',
          hash: 'h',
          blob: new Blob(['a'], { type: 'image/webp' }),
        },
      ],
    },
  ];
  let now = 1_000_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const api = vi.fn<(path: string, options?: unknown) => Promise<unknown>>(async (path) => {
    if (path === '/api/admin/upload-batches') return { code: 0, data: { id: 'batch' } };
    if (path.endsWith('/complete')) return { code: 0, data: { chapterId: 1 } };
    if (path.includes('?chapter=')) return createBatchView('https://cos.test/new');
    // 模拟前面的文件占用了大量时间：签名签发后、本文件开始上传前已过去 61 秒。
    now += 61_000;
    return createBatchView('https://cos.test/old');
  });
  vi.stubGlobal('$fetch', api);
  const uploaded: Array<string> = [];
  vi.mocked(uploadWithProgress)
    .mockReset()
    .mockImplementation(async (url) => {
      uploaded.push(url);
    });
  try {
    await importer.upload();
  } finally {
    clock.mockRestore();
  }
  expect(uploaded).toEqual(['https://cos.test/new']);
  expect(api.mock.calls.map(([url]) => url)).toContain('/api/admin/upload-batches/batch?chapter=c');
  expect(chapterAt(importer, 0).completed).toBe(true);
});
