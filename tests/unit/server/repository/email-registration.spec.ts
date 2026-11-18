import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(), queryRaw: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn(),
}));
vi.mock('~/server/utils/db', () => ({ useDB: () => ({ $transaction: mocks.transaction }) }));
import { createUserWithCode } from '~/server/repository/email-verification';

const now = new Date('2026-11-18T10:00:00Z');
const input = { email: 'User@Example.com', username: 'Alice__', passwordHash: 'bcrypt hash', now, verifyHash: vi.fn() };
const record = { id: 1, code_hash: 'abcdef', expires_at: new Date(now.getTime() + 60_000), attempts: 0, pending_token: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.transaction.mockImplementation((fn) => fn({
    $queryRaw: mocks.queryRaw,
    emailVerificationCode: { update: mocks.update, delete: mocks.delete },
    user: { create: mocks.create },
  }));
  mocks.queryRaw.mockResolvedValue([record]);
  mocks.create.mockResolvedValue({ id: 7, nickname: 'Alice__', role: 'Normal' });
  mocks.update.mockResolvedValue({});
  mocks.delete.mockResolvedValue({});
  input.verifyHash.mockReturnValue(true);
});

test('有效验证码在同一事务中创建普通用户并消费记录', async () => {
  expect(await createUserWithCode(input)).toEqual({ kind: 'created', user: { id: 7, nickname: 'Alice__', role: 'Normal' } });
  expect(mocks.create).toHaveBeenCalledWith({
    data: { email: input.email, username: input.username, nickname: input.username,
      password: input.passwordHash, role: 'Normal', status: 'Enable' },
    select: { id: true, nickname: true, role: true },
  });
  expect(mocks.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  expect(mocks.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mocks.create.mock.invocationCallOrder[0]);
  expect(mocks.create.mock.invocationCallOrder[0]).toBeLessThan(mocks.delete.mock.invocationCallOrder[0]);
});

test('错误验证码计数在事务内提交，且不创建账号', async () => {
  input.verifyHash.mockReturnValue(false);
  expect(await createUserWithCode(input)).toEqual({ kind: 'invalid' });
  expect(mocks.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { attempts: { increment: 1 } } });
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.delete).not.toHaveBeenCalled();
});

test.each([
  ['无记录', []],
  ['已过期', [{ ...record, expires_at: now }]],
  ['失败五次', [{ ...record, attempts: 5 }]],
  ['新验证码正在发送中', [{ ...record, pending_token: 'pending' }]],
])('%s 时拒绝注册而不创建用户', async (_label, rows) => {
  mocks.queryRaw.mockResolvedValue(rows);
  expect(await createUserWithCode(input)).toEqual({ kind: 'invalid' });
  expect(mocks.create).not.toHaveBeenCalled();
});

test('创建用户冲突时事务抛出异常，验证码不被删除', async () => {
  mocks.create.mockRejectedValue(new Error('duplicate'));
  await expect(createUserWithCode(input)).rejects.toThrow('duplicate');
  expect(mocks.delete).not.toHaveBeenCalled();
});
