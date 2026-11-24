import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { H3Event } from 'h3';
import * as service from '~/server/service/history';
const mocks = vi.hoisted(() => ({
  reader: vi.fn(), session: vi.fn(), recordView: vi.fn(), list: vi.fn(), find: vi.fn(), remove: vi.fn(), clear: vi.fn(), url: vi.fn(),
}));
vi.mock('~/server/repository/reader', () => ({ findEnabledReaderById: mocks.reader }));
vi.mock('~/server/repository/history', () => mocks);
vi.mock('~/server/service/resource', () => ({ getResourceURL: mocks.url }));
const event = {} as H3Event;
const row = () => ({
  work_id: 3, last_viewed_at: new Date('2026-11-11T00:00:00Z'),
  Work: { title: '作品', author: '作者', content_type: 'Novel', status: 'Enable', deleted_at: null, Cover: null },
});
beforeAll(() => vi.stubGlobal('requireUserSession', mocks.session));
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { accountType: 'reader', id: 7 } });
  mocks.reader.mockResolvedValue({ id: 7, session_version: 0 });
  mocks.url.mockReturnValue('cover-url');
});
test('每次鉴权查询当前数据库读者状态', async () => {
  expect(await service.requireHistoryReader(event)).toBe(7);
  expect(mocks.reader).toHaveBeenCalledWith(7);
  mocks.reader.mockResolvedValue(null);
  await expect(service.requireHistoryReader(event)).rejects.toMatchObject({ statusCode: 401 });
});

test('密码重置后旧会话无法读取历史或收藏，重新登录后恢复', async () => {
  mocks.reader.mockResolvedValue({ id: 7, session_version: 1 });
  await expect(service.requireHistoryReader(event)).rejects.toMatchObject({ statusCode: 401 });
  mocks.session.mockResolvedValue({ user: { accountType: 'reader', id: 7 }, secure: { readerSessionVersion: 1 } });
  expect(await service.requireHistoryReader(event)).toBe(7);
});
test.each([{}, { user: { id: 7, accountType: 'admin' } }, { user: { id: 7 } },
  { user: { id: '7', accountType: 'reader' } }, { user: { id: 0, accountType: 'reader' } }])('拒绝匿名/管理员/非法ID，不能碰撞reader ID %j', async (session) => {
  mocks.session.mockResolvedValue(session);
  await expect(service.requireHistoryReader(event)).rejects.toMatchObject({ statusCode: 401 });
  expect(mocks.reader).not.toHaveBeenCalled();
});
test('成功浏览与未发布/删除/不存在作品失败', async () => {
  mocks.recordView.mockResolvedValue(true);
  expect(await service.recordView(7, 3)).toBeNull();
  expect(mocks.recordView).toHaveBeenCalledWith(7, 3);
  mocks.recordView.mockResolvedValue(false);
  await expect(service.recordView(7, 3)).rejects.toThrow();
});
test.each(['Disable', 'deleted'])('不可用作品不暴露私有详情或生成资源签名 %s', async (kind) => {
  const value = row();
  if (kind === 'Disable') value.Work.status = 'Disable';
  else value.Work.deleted_at = new Date();
  mocks.find.mockResolvedValue(value);
  expect(await service.find(7, 3, 'base')).toEqual({ workId: 3, lastViewedAt: '2026-11-11T00:00:00.000Z', availability: 'unavailable', work: null });
  expect(mocks.url).not.toHaveBeenCalled();
});
test('列表camelCase且只返回公共作品信息，详情缺失为null', async () => {
  mocks.list.mockResolvedValue({ rows: [row()], total: 1 });
  const input = { page: 2, pageSize: 20, type: 'novel' as const };
  expect(await service.list(7, input, 'base')).toEqual({ page: 2, pageSize: 20, total: 1, list: [{
    workId: 3, lastViewedAt: '2026-11-11T00:00:00.000Z', availability: 'available',
    work: { title: '作品', author: '作者', type: 'novel', coverUrl: 'cover-url' },
  }] });
  expect(mocks.list).toHaveBeenCalledWith(7, input);
  mocks.find.mockResolvedValue(null);
  expect(await service.find(7, 3, 'base')).toBeNull();
});
test('删除和清空仅转交当前reader且幂等返回null', async () => {
  expect(await service.remove(7, 3)).toBeNull();
  expect(await service.remove(7, 3)).toBeNull();
  expect(mocks.remove).toHaveBeenCalledWith(7, 3);
  expect(await service.clear(7)).toBeNull();
  expect(mocks.clear).toHaveBeenCalledWith(7);
});
