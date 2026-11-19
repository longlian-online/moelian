import { beforeEach, expect, test, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ add: vi.fn(), find: vi.fn(), list: vi.fn(), remove: vi.fn(), clear: vi.fn(), url: vi.fn() }));
vi.mock('~/server/repository/favorites', () => mocks);
vi.mock('~/server/service/resource', () => ({ getResourceURL: mocks.url }));
import * as service from '~/server/service/favorites';
beforeEach(() => vi.resetAllMocks());
test('收藏和状态按当前reader传递，不接受他人ID；重复添加幂等', async () => {
  mocks.add.mockResolvedValue(true);
  expect(await service.add(7, 3)).toEqual({ favorited: true });
  expect(await service.add(7, 3)).toEqual({ favorited: true });
  expect(mocks.add).toHaveBeenCalledWith(7, 3);
  mocks.find.mockResolvedValue(null);
  expect(await service.status(8, 3)).toEqual({ favorited: false });
  expect(mocks.find).toHaveBeenCalledWith(8, 3);
  mocks.add.mockResolvedValue(false);
  await expect(service.add(7, 9)).rejects.toThrow();
});
test.each(['Disable', 'deleted'])('下架或删除作品只提供安全占位：%s', async kind => {
  mocks.list.mockResolvedValue({ rows: [{ work_id: 3, created_at: new Date(0), Work: { title: 'secret', status: kind === 'Disable' ? 'Disable' : 'Enable', deleted_at: kind === 'deleted' ? new Date() : null } }], total: 1 });
  const input = { page: 1, pageSize: 20, type: 'all' as const };
  expect(await service.list(7, input, 'base')).toEqual({ list: [{ workId: 3, createdAt: new Date(0).toISOString(), availability: 'unavailable', work: null }], total: 1, page: 1, pageSize: 20 });
  expect(mocks.url).not.toHaveBeenCalled();
  expect(mocks.list).toHaveBeenCalledWith(7, input);
});
test('取消和清空只能针对当前reader，幂等', async () => {
  await service.remove(7, 3); await service.remove(7, 3); await service.clear(7);
  expect(mocks.remove).toHaveBeenCalledWith(7, 3);
  expect(mocks.clear).toHaveBeenCalledWith(7);
});
