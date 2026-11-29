import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  batchBindWorksToTag,
  batchUnbindWorksFromTag,
  create,
  update,
} from '#server/repository/tag';

const db = vi.hoisted(() => ({
  $transaction: vi.fn<(ops: Array<unknown>) => Promise<Array<unknown>>>(),
  resource: { update: vi.fn<(...args: Array<unknown>) => unknown>() },
  tag: {
    create: vi.fn<(...args: Array<unknown>) => unknown>(),
    update: vi.fn<(...args: Array<unknown>) => unknown>(),
  },
  workTags: {
    createMany: vi.fn<(...args: Array<unknown>) => Promise<{ count: number }>>(),
    deleteMany: vi.fn<(...args: Array<unknown>) => Promise<{ count: number }>>(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('useDB', () => db);
  vi.stubGlobal('pagination', ({ page, limit }: { page: number; limit: number }) => ({
    skip: (page - 1) * limit,
    take: limit,
  }));
  db.$transaction.mockImplementation(async (ops: Array<unknown>) => ops);
  db.tag.create.mockReturnValue('tag.create');
  db.tag.update.mockReturnValue('tag.update');
  db.resource.update.mockReturnValue('resource.update');
  db.workTags.createMany.mockResolvedValue({ count: 2 });
  db.workTags.deleteMany.mockResolvedValue({ count: 1 });
});

afterEach(() => vi.unstubAllGlobals());

describe('批量追加标签关联', () => {
  test('一次写入全部作品并跳过已存在的关联', async () => {
    const result = await batchBindWorksToTag(1, [10, 11], db as never);

    expect(db.workTags.createMany).toHaveBeenCalledOnce();
    expect(db.workTags.createMany).toHaveBeenCalledWith({
      data: [
        { work_id: 10, tag_id: 1 },
        { work_id: 11, tag_id: 1 },
      ],
      skipDuplicates: true,
    });
    expect(result).toEqual({ count: 2 });
  });

  test('作品列表为空时不访问数据库', async () => {
    const result = await batchBindWorksToTag(1, [], db as never);

    expect(db.workTags.createMany).not.toHaveBeenCalled();
    expect(result).toEqual({ count: 0 });
  });
});

describe('批量解除标签关联', () => {
  test('只删除该标签与指定作品的关联', async () => {
    const result = await batchUnbindWorksFromTag(1, [10, 11], db as never);

    expect(db.workTags.deleteMany).toHaveBeenCalledOnce();
    expect(db.workTags.deleteMany).toHaveBeenCalledWith({
      where: { tag_id: 1, work_id: { in: [10, 11] } },
    });
    expect(result).toEqual({ count: 1 });
  });

  test('作品列表为空时不访问数据库', async () => {
    const result = await batchUnbindWorksFromTag(1, [], db as never);

    expect(db.workTags.deleteMany).not.toHaveBeenCalled();
    expect(result).toEqual({ count: 0 });
  });
});

describe('新增与更新标签封面资源', () => {
  test('新增标签未提供封面时不更新资源状态', async () => {
    await create({ content: '科幻', cover_id: null });

    expect(db.tag.create).toHaveBeenCalledOnce();
    expect(db.resource.update).not.toHaveBeenCalled();
  });

  test('更新标签未提供封面时不更新资源状态', async () => {
    await update(1, { content: '奇幻', cover_id: undefined });

    expect(db.tag.update).toHaveBeenCalledOnce();
    expect(db.resource.update).not.toHaveBeenCalled();
  });
});
