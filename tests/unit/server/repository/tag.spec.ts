import { beforeEach, describe, expect, test, vi } from 'vitest';

import { batchBindWorksToTag, batchUnbindWorksFromTag } from '~/server/repository/tag';

const db = vi.hoisted(() => ({
  workTags: { createMany: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock('~/server/utils/db', () => ({
  pagination: ({ page, limit }: { page: number; limit: number }) => ({
    skip: (page - 1) * limit,
    take: limit,
  }),
  useDB: () => db,
}));

beforeEach(() => {
  vi.clearAllMocks();
  db.workTags.createMany.mockResolvedValue({ count: 2 });
  db.workTags.deleteMany.mockResolvedValue({ count: 1 });
});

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
