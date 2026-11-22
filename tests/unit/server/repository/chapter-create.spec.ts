import { afterEach, expect, it, vi } from 'vitest';

import { create } from '~/server/repository/chapter';

afterEach(() => vi.unstubAllGlobals());
it('旧创建入口也跳过上传批次已预留的编号', async () => {
  let created: unknown;
  const tx = {
    $queryRaw: vi
      .fn<(...args: Array<unknown>) => Promise<Array<{ id: number }>>>()
      .mockResolvedValue([{ id: 1 }]),
    work: {
      findFirst: vi
        .fn<(...args: Array<unknown>) => Promise<{ id: number; content_type: string }>>()
        .mockResolvedValue({ id: 1, content_type: 'Manga' }),
    },
    chapter: {
      count: vi.fn<(...args: Array<unknown>) => Promise<number>>().mockResolvedValue(0),
      aggregate: vi
        .fn<(...args: Array<unknown>) => Promise<{ _max: { no: number | null } }>>()
        .mockResolvedValue({ _max: { no: 3 } }),
      create: vi.fn<(args: { data: unknown }) => Promise<unknown>>(async ({ data }) => {
        created = data;
        return data;
      }),
    },
    uploadBatchChapter: {
      findMany: vi
        .fn<(...args: Array<unknown>) => Promise<Array<{ no: number; title: string }>>>()
        .mockResolvedValue([{ no: 8, title: '另一章' }]),
    },
  };
  vi.stubGlobal('useDB', () => ({
    chapter: tx.chapter,
    $transaction: (callback: (db: unknown) => unknown) => callback(tx),
  }));
  await create({
    work_id: 1,
    title: '新章节',
    content_type: 'Manga',
    biz_no: 'b',
  });
  expect(created).toMatchObject({ no: 9, priority: 90, status: 'Disable' });
});
