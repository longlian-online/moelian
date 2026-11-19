import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import type { H3Event } from 'h3';
import { requireUploadAdmin } from '~/server/utils/upload-auth';
const requireSession = vi.fn();
beforeEach(() => { vi.stubGlobal('requireUserSession', requireSession); });
afterAll(() => vi.unstubAllGlobals());
test.each(['reader', undefined])('上传拒绝 %s 会话，即使携带管理员 ID 和角色', async (accountType) => {
  requireSession.mockResolvedValue({ user: { id: 7, role: 'SuperAdmin', accountType } });
  await expect(requireUploadAdmin({} as H3Event)).rejects.toThrow();
});
test('上传允许明确标记的管理员', async () => {
  requireSession.mockResolvedValue({ user: { id: 7, role: 'SuperAdmin', accountType: 'admin' } });
  expect(await requireUploadAdmin({} as H3Event)).toMatchObject({ id: 7, accountType: 'admin' });
});
