import { expect, it, vi } from 'vitest';

import { createReaderUploadEngine } from '../../src/client/reader.ts';
import type { SubmissionTransport } from '../../src/client/types.ts';
import {
  createFileFromBytes,
  createIllustratedDocxFixture,
  createLongTxtFixture,
  createSyntheticPng,
} from '../fixtures/synthetic-builders.ts';
import { getNodeTestProcessor } from './setup-wasm.ts';

const context = { mode: 'work', workId: 19, contentType: 'Novel' } as const;
const fixture = (putObject: SubmissionTransport['putObject'], failCommit = false) => {
  const calls: Array<{ action: string; title?: string; workId: number; resourceId?: number }> = [];
  const engine = createReaderUploadEngine({
    retryMinTimeoutMs: 1,
    processorOverride: getNodeTestProcessor(),
    transport: {
      submit: true,
      putObject,
      initChapterUpload: async (input) => {
        calls.push({ action: 'init', title: input.title, workId: input.workId });
        return {
          resourceId: 5,
          originalProductId: null,
          files: input.files.map((file) => ({
            storageName: file.storageName,
            size: file.size,
            url: 'init/' + file.storageName,
          })),
        };
      },
      presignChapterUpload: async (input) => {
        calls.push({ action: 'presign', workId: input.workId, resourceId: input.resourceId });
        return {
          resourceId: input.resourceId,
          files: input.storageNames.map((storageName) => ({
            storageName,
            url: 'presign/' + storageName,
          })),
        };
      },
      commitChapterUpload: async (input) => {
        calls.push({
          action: 'commit',
          title: input.title,
          workId: input.workId,
          resourceId: input.resourceId,
        });
        if (failCommit) {
          failCommit = false;
          throw new Error('确认响应中断');
        }
        return {
          chapterId: 8,
          workId: input.workId,
          title: input.title ?? '章节',
          pageCount: null,
          wordCount: 5,
          published: false,
          workPublished: false,
        };
      },
    },
  });
  const job = () => engine.getSnapshot().jobs[0];
  const finish = async () =>
    vi.waitFor(() => expect(job()?.capabilities.canDismiss).toBe(true), { timeout: 10000 });
  return { engine, calls, job, finish };
};
it('漫画投稿共用管理端散图处理，按页直传且不能直接发布', async () => {
  const { engine, calls, job, finish } = fixture(async () => {});
  try {
    const input = ['002.png', '001.png'].map((name) =>
      createFileFromBytes(createSyntheticPng(32, 40), name, { type: 'image/png' }),
    );
    const scan = await engine.inspect(input, { ...context, contentType: 'Manga' });
    await engine.commit(scan.inspectionId, {
      selectedItemIds: scan.items.map((i) => i.itemId),
      autoPublish: true,
      publishWork: true,
    });
    await finish();
    expect(job()).toMatchObject({ status: 'completed', autoPublish: false, publishWork: false });
    expect(calls.map((c) => c.action)).toEqual(['init', 'commit']);
  } finally {
    await engine.dispose();
  }
}, 15000);
it('投稿复用管理端队列，失败续签和重试确认均不携带发布权限', async () => {
  const urls: Array<string> = [],
    progress: Array<number> = [];
  let active = 0,
    peak = 0;
  const { engine, calls, job, finish } = fixture(async (input) => {
    urls.push(input.url);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 20));
    active--;
    if (input.url === 'init/index.json') throw Error('network');
    input.onProgress?.({ loaded: input.blob.size, total: input.blob.size });
  }, true);
  engine.subscribe(() => progress.push(job()?.progressPercent ?? 0));
  try {
    const scan = await engine.inspect([createIllustratedDocxFixture()], context);
    await engine.commit(scan.inspectionId, {
      selectedItemIds: scan.items.map((i) => i.itemId),
      autoPublish: true,
      publishWork: true,
    });
    await finish();
    expect(job()).toMatchObject({ status: 'completed', autoPublish: false, publishWork: false });
    expect(calls.map((c) => c.action)).toEqual(['init', 'presign', 'commit', 'commit']);
    expect(calls[2]).toEqual(calls[3]);
    expect(calls[2]).toMatchObject({ workId: 19, resourceId: 5 });
    expect(peak).toBeGreaterThan(1);
    expect(urls.filter((x) => x.startsWith('presign'))).toEqual(['presign/index.json']);
    expect(progress.at(-1)).toBe(100);
  } finally {
    await engine.dispose();
  }
});
it('取消正在直传的稿件不会提交', async () => {
  const { engine, calls, job } = fixture(
    async ({ signal }) =>
      new Promise<void>((resolve) =>
        signal?.addEventListener('abort', () => resolve(), { once: true }),
      ),
  );
  try {
    const scan = await engine.inspect([createLongTxtFixture()], context);
    const id = await engine.commit(scan.inspectionId, {
      selectedItemIds: scan.items.map((i) => i.itemId),
      splitTxt: false,
    });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await engine.control(id, 'cancel');
    expect(calls.map((c) => c.action)).toEqual(['init']);
    expect(job()).toMatchObject({ status: 'cancelled', totalUnits: 1 });
  } finally {
    await engine.dispose();
  }
});
it('长篇 TXT 按选中章节计算上传上限，部分失败时仅重试失败章节', async () => {
  let fail = true,
    puts = 0;
  const { engine, calls, job, finish } = fixture(async () => {
    if (++puts > 1 && fail) throw Error('network');
  });
  try {
    const text = Array.from(
      { length: 101 },
      (_, i) => '第' + (i + 1) + '章 小说标题\n正文内容',
    ).join('\n');
    const scan = await engine.inspect([new File([text], '连载.txt')], context);
    expect(scan.txtSplitPreview?.chapters).toHaveLength(101);
    const selectedItemIds = scan.items.map((i) => i.itemId);
    await expect(engine.commit(scan.inspectionId, { selectedItemIds })).rejects.toThrow('上限');
    const id = await engine.commit(scan.inspectionId, {
      selectedItemIds,
      txtChapterIndices: [0, 100],
    });
    await finish();
    expect(job()).toMatchObject({ status: 'partial-failed', totalUnits: 2, completedUnits: 1 });
    fail = false;
    await engine.control(id, 'retry');
    await finish();
    expect(job()?.status).toBe('completed');
    expect(calls.filter((c) => c.action === 'commit').map((c) => c.title)).toEqual([
      scan.txtSplitPreview?.chapters[0]?.title,
      scan.txtSplitPreview?.chapters[100]?.title,
    ]);
    expect(calls.filter((c) => c.action === 'init')).toHaveLength(2);
  } finally {
    await engine.dispose();
  }
});
