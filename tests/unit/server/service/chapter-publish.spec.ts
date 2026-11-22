import { beforeEach, expect, test, vi } from 'vitest';

import * as dao from '~/server/repository/chapter';
import { publishAll } from '~/server/service/chapter';

vi.mock('~/server/repository/chapter');
vi.mock('~/server/lib/winston');
beforeEach(() => vi.clearAllMocks());

test('全部发布返回结果统计', async () => {
  vi.mocked(dao.publishAllReady).mockResolvedValue({
    published: 2,
    skipped: 1,
  });
  expect(await publishAll(10)).toEqual({ published: 2, skipped: 1 });
});

test('不存在或已删除作品不能发布', async () => {
  vi.mocked(dao.publishAllReady).mockResolvedValue(null);
  await expect(publishAll(10)).rejects.toThrow('数据不存在');
});
