import { beforeEach, expect, it, vi } from 'vitest';

import * as repo from '~/server/repository/resource';
import { deleteObjectByKey } from '~/server/service/cos';
import { deleteExpiredResource } from '~/server/service/resource';

vi.mock('~/server/repository/resource');
vi.mock('~/server/service/cos');
vi.mock('~/server/lib/winston');
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(repo.getExpiredResources).mockResolvedValue([
    {
      id: 1,
      key: 'ExtractManga/candidate/',
      name: 'candidate',
      ext: '',
      size: 123,
      type: 'ExtractManga',
      status: 'Disable',
      created_at: new Date(0),
      updated_at: new Date(0),
      cleanup_claimed_at: null,
    },
  ]);
});
it('旧过期快照未能抢占时不删除已被续租的资源', async () => {
  vi.mocked(repo.claimExpiredResource).mockResolvedValue(false);
  await deleteExpiredResource();
  expect(deleteObjectByKey).not.toHaveBeenCalled();
  expect(repo.deleteResourceByID).not.toHaveBeenCalled();
});
it('仅抢占成功后才清理COS和数据库记录', async () => {
  vi.mocked(repo.claimExpiredResource).mockResolvedValue(true);
  await deleteExpiredResource();
  expect(deleteObjectByKey).toHaveBeenCalledWith('ExtractManga/candidate/');
  expect(repo.deleteResourceByID).toHaveBeenCalledWith(1);
});
