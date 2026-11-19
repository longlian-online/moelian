import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as repo from '~/server/repository/history';
const db = {
  work: { findFirst: vi.fn() },
  readerHistory: { upsert: vi.fn(), findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  $transaction: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('useDB', () => db);
  db.$transaction.mockImplementation((input) => typeof input === 'function' ? input(db) : Promise.all(input));
  db.work.findFirst.mockResolvedValue({ id: 3 });
});
afterEach(() => vi.unstubAllGlobals());
test('浏览检查Enable且未删；唯一reader/work upsert更新不清空任何阅读进度', async () => {
  expect(await repo.recordView(7, 3)).toBe(true);
  expect(db.work.findFirst).toHaveBeenCalledWith({ where: { id: 3, status: 'Enable', deleted_at: null }, select: { id: true } });
  expect(db.readerHistory.upsert).toHaveBeenCalledWith({
    where: { reader_id_work_id: { reader_id: 7, work_id: 3 } },
    create: { reader_id: 7, work_id: 3 }, update: { last_viewed_at: expect.any(Date) }, select: { id: true },
  });
  expect(Object.keys(db.readerHistory.upsert.mock.calls[0][0].update)).toEqual(['last_viewed_at']);
});
test('已删除/停用/不存在作品不写入', async () => {
  db.work.findFirst.mockResolvedValue(null);
  expect(await repo.recordView(7, 3)).toBe(false);
  expect(db.readerHistory.upsert).not.toHaveBeenCalled();
});
test.each(['all', 'manga', 'novel'] as const)('分页稳定按最近浏览及ID倒序，列表计数同reader/type %s', async (type) => {
  db.readerHistory.findMany.mockResolvedValue([]);
  db.readerHistory.count.mockResolvedValue(8);
  expect(await repo.list(7, { page: 3, pageSize: 2, type })).toEqual({ rows: [], total: 8 });
  const expectedWhere = { reader_id: 7, ...(type === 'all' ? {} : { Work: { content_type: type === 'manga' ? 'Manga' : 'Novel' } }) };
  expect(db.readerHistory.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expectedWhere, orderBy: [{ last_viewed_at: 'desc' }, { id: 'desc' }], skip: 4, take: 2,
  }));
  expect(db.readerHistory.count).toHaveBeenCalledWith({ where: expectedWhere });
  expect(db.$transaction).toHaveBeenCalledWith(expect.any(Array), { isolationLevel: 'RepeatableRead' });
  const select = db.readerHistory.findMany.mock.calls[0][0].select;
  expect(select.chapter_id).toBeUndefined();
  expect(select.position).toBeUndefined();
  expect(select.last_read_at).toBeUndefined();
});
test('详情与单条删除均使用reader/work；清空仅当前reader', async () => {
  await repo.find(7, 3);
  expect(db.readerHistory.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { reader_id_work_id: { reader_id: 7, work_id: 3 } } }));
  db.readerHistory.deleteMany.mockResolvedValue({ count: 0 });
  await repo.remove(7, 3);
  await repo.remove(7, 3);
  expect(db.readerHistory.deleteMany).toHaveBeenNthCalledWith(1, { where: { reader_id: 7, work_id: 3 } });
  expect(db.readerHistory.deleteMany).toHaveBeenNthCalledWith(2, { where: { reader_id: 7, work_id: 3 } });
  await repo.clear(7);
  expect(db.readerHistory.deleteMany).toHaveBeenLastCalledWith({ where: { reader_id: 7 } });
});
