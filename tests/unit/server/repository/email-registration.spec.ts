import { beforeEach, expect, test, vi } from 'vitest';
import { consumeRegisterCode } from '~/server/repository/email-verification';
const mocks = vi.hoisted(() => ({ transaction: vi.fn(), queryRaw: vi.fn(), update: vi.fn(), delete: vi.fn() }));
vi.mock('~/server/utils/db', () => ({ useDB: () => ({ $transaction: mocks.transaction }) }));
const now = new Date('2026-11-18T10:00:00Z');
const input = { email: 'alice@example.com', now, verifyHash: vi.fn() };
const record = { id: 1, code_hash: 'abcdef', expires_at: new Date(now.getTime() + 60_000), attempts: 0, pending_token: null };
beforeEach(() => {
 vi.clearAllMocks(); mocks.transaction.mockImplementation(fn => fn({ $queryRaw: mocks.queryRaw, emailVerificationCode: { update: mocks.update, delete: mocks.delete } }));
 mocks.queryRaw.mockResolvedValue([record]); input.verifyHash.mockReturnValue(true);
});
test('行锁后消费有效验证码，不在验码阶段创建账号', async () => {
 expect(await consumeRegisterCode(input)).toBe(true);
 expect(mocks.queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
 expect(mocks.delete).toHaveBeenCalledWith({ where: { id: 1 } });
});
test('错误验证码计数提交，不消费', async () => {
 input.verifyHash.mockReturnValue(false);
 expect(await consumeRegisterCode(input)).toBe(false);
 expect(mocks.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { attempts: { increment: 1 } } });
 expect(mocks.delete).not.toHaveBeenCalled();
});
test.each([{ rows: [] }, { rows: [{ ...record, expires_at: now }] }, { rows: [{ ...record, attempts: 5 }] }, { rows: [{ ...record, pending_token: 'pending', pending_until: new Date(now.getTime() + 60_000) }] }])('失效状态拒绝校验 %#', async ({ rows }) => {
 mocks.queryRaw.mockResolvedValue(rows);
 expect(await consumeRegisterCode(input)).toBe(false);
 expect(mocks.delete).not.toHaveBeenCalled();
});
