import { beforeEach, expect, test, vi } from 'vitest';
import { consumeLoginCode } from '~/server/repository/email-verification';

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), queryRaw: vi.fn(), update: vi.fn(), findFirst: vi.fn(), delete: vi.fn() }));
vi.mock('~/server/utils/db', () => ({ useDB: () => ({ $transaction: mocks.transaction }) }));

const now = new Date('2026-11-18T10:00:00Z');
const input = { email: 'User@Example.com', now, verifyHash: vi.fn() };
const record = { id: 1, code_hash: 'abcdef', expires_at: new Date(now.getTime() + 60_000), attempts: 0, pending_token: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.transaction.mockImplementation((fn) => fn({
    $queryRaw: mocks.queryRaw,
    emailVerificationCode: { update: mocks.update, delete: mocks.delete },
    reader: { findFirst: mocks.findFirst, update: mocks.update },
  }));
  mocks.queryRaw.mockResolvedValue([record]);
  mocks.findFirst.mockResolvedValue({ id: 7, username: 'Alice', session_version: 3 });
  mocks.update.mockResolvedValue({});
  mocks.delete.mockResolvedValue({});
  input.verifyHash.mockReturnValue(true);
});

test('验证码有效且账号启用时消费记录并返回会话用户', async () => {
  expect(await consumeLoginCode(input)).toEqual({ kind: 'valid', user: { id: 7, username: 'Alice', session_version: 3 } });
  expect(mocks.findFirst).toHaveBeenCalledWith({
    where: { email: input.email, status: 'Enable', deleted_at: null },
    select: { id: true, username: true, session_version: true },
  });
  expect(mocks.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { last_login: now } });
  expect(mocks.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  expect(mocks.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mocks.delete.mock.invocationCallOrder[0]);
});

test('验证码错误累计次数，不消费验证码', async () => {
  input.verifyHash.mockReturnValue(false);
  expect(await consumeLoginCode(input)).toEqual({ kind: 'invalid' });
  expect(mocks.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { attempts: { increment: 1 } } });
  expect(mocks.findFirst).not.toHaveBeenCalled();
  expect(mocks.delete).not.toHaveBeenCalled();
});

test.each([
  ['不存在', []],
  ['过期', [{ ...record, expires_at: now }]],
  ['失败已达五次', [{ ...record, attempts: 5 }]],
  ['新码发送中', [{ ...record, pending_token: 'pending', pending_until: new Date(now.getTime() + 60_000) }]],
])('%s 时拒绝登录', async (_name, rows) => {
  mocks.queryRaw.mockResolvedValue(rows);
  expect(await consumeLoginCode(input)).toEqual({ kind: 'invalid' });
  expect(mocks.findFirst).not.toHaveBeenCalled();
});

test('账号被停用或删除时不消费验证码', async () => {
  mocks.findFirst.mockResolvedValue(null);
  expect(await consumeLoginCode(input)).toEqual({ kind: 'invalid' });
  expect(mocks.delete).not.toHaveBeenCalled();
});
