import { afterEach, describe, expect, test, vi } from 'vitest';

import { publishAllReady } from '~/server/repository/chapter';
import type { Prisma } from '~~/generated/prisma/client';

interface Row {
  id: number;
  work_id: number;
  status: 'Enable' | 'Disable';
  deleted_at: Date | null;
  content_type: 'Manga' | 'Novel';
  product_id: number | null;
  content_id: number | null;
}
const chapter = (id: number, overrides: Partial<Row> = {}): Row => ({
  id,
  work_id: 10,
  status: 'Disable',
  deleted_at: null,
  content_type: 'Manga',
  product_id: 1,
  content_id: null,
  ...overrides,
});
const matches = (row: Row, where: Prisma.ChapterWhereInput): boolean => {
  if (where.work_id !== undefined && row.work_id !== where.work_id) return false;
  if (where.status !== undefined && row.status !== where.status) return false;
  if (where.deleted_at === null && row.deleted_at !== null) return false;
  if (where.content_type !== undefined && row.content_type !== where.content_type) return false;
  if (
    where.product_id &&
    typeof where.product_id === 'object' &&
    where.product_id.not === null &&
    row.product_id === null
  )
    return false;
  if (
    where.content_id &&
    typeof where.content_id === 'object' &&
    where.content_id.not === null &&
    row.content_id === null
  )
    return false;
  if (where.OR && !where.OR.some((filter) => matches(row, filter))) return false;
  return true;
};
const database = (rows: Array<Row>, exists = true) => {
  const tx = {
    $queryRaw: vi.fn<() => Promise<Array<{ id: number }>>>(async () =>
      exists ? [{ id: 10 }] : [],
    ),
    chapter: {
      count: vi.fn<(args: { where: Prisma.ChapterWhereInput }) => Promise<number>>(
        async ({ where }) => rows.filter((row) => matches(row, where)).length,
      ),
      updateMany: vi.fn<(args: { where: Prisma.ChapterWhereInput }) => Promise<{ count: number }>>(
        async ({ where }) => {
          const ready = rows.filter((row) => matches(row, where));
          ready.forEach((row) => {
            row.status = 'Enable';
          });
          return { count: ready.length };
        },
      ),
    },
  };
  vi.stubGlobal('useDB', () => ({
    $transaction: (callback: (value: typeof tx) => unknown) => callback(tx),
  }));
  return tx;
};

afterEach(() => vi.unstubAllGlobals());

describe('发布当前作品全部已就绪章节', () => {
  test('发布漫画、新版小说和旧版小说，跳过未就绪、已发布及已删除章节', async () => {
    const rows = [
      chapter(1),
      chapter(2, { content_type: 'Novel' }),
      chapter(3, { content_type: 'Novel', product_id: null, content_id: 2 }),
      chapter(4, { product_id: null }),
      chapter(5, { content_type: 'Novel', product_id: null }),
      chapter(6, { status: 'Enable' }),
      chapter(7, { deleted_at: new Date() }),
      chapter(8, { work_id: 20 }),
    ];
    database(rows);
    expect(await publishAllReady(10)).toEqual({ published: 3, skipped: 3 });
    expect(rows.filter((row) => row.status === 'Enable').map((row) => row.id)).toEqual([
      1, 2, 3, 6,
    ]);
  });

  test('重复发布幂等，第二次不再修改章节', async () => {
    const rows = [chapter(1), chapter(2, { product_id: null })];
    database(rows);
    expect(await publishAllReady(10)).toEqual({ published: 1, skipped: 1 });
    expect(await publishAllReady(10)).toEqual({ published: 0, skipped: 2 });
  });

  test('作品不存在或已删除时不操作章节', async () => {
    const tx = database([chapter(1)], false);
    expect(await publishAllReady(10)).toBeNull();
    expect(tx.chapter.updateMany).not.toHaveBeenCalled();
  });
});
