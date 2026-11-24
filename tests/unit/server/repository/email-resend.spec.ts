import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { Prisma } from '_db';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import {
  reserveEmailVerificationCode, saveEmailVerificationCode, releaseEmailVerificationCode,
  consumeLoginCode, consumeRegisterCode, consumeResetCode,
} from '~/server/repository/email-verification';

const mocks = vi.hoisted(() => ({ client: {} }));
vi.mock('~/server/utils/db', () => ({ useDB: () => mocks.client }));
// Prisma 将无时区 timestamp 作为 UTC Date 返回，显式对齐 PGlite 的解析行为。
const db = new PGlite({ parsers: { 1114: value => new Date(value.replace(' ', 'T') + 'Z') } });
const email = 'reader@example.com';

function clientFor(database: Pick<PGlite, 'query'>) {
  return {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = Prisma.sql(strings, ...values);
      return (await database.query(sql.text, sql.values)).rows;
    },
    emailVerificationCode: {
      update: async ({ where }: { where: { id: number } }) => database.query('UPDATE "EmailVerificationCode" SET attempts = attempts + 1 WHERE id = $1', [where.id]),
      delete: async ({ where }: { where: { id: number } }) => database.query('DELETE FROM "EmailVerificationCode" WHERE id = $1', [where.id]),
    },
    reader: { findFirst: async () => ({ id: 2, username: 'reader', session_version: 4 }), update: async () => ({}) },
  };
}
beforeAll(async () => {
  const migration = readFileSync(new URL('../../../../prisma/migrations/20261117113000_email_verification_codes/migration.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  mocks.client = {
    ...clientFor(db),
    $transaction: (operation: (client: ReturnType<typeof clientFor>) => Promise<unknown>) => db.transaction(tx => operation(clientFor(tx))),
  };
}, 30_000);
beforeEach(() => db.exec('TRUNCATE "EmailVerificationCode"'));
afterAll(() => db.close());

test('找回码与登录码、注册码隔离，消费后保留原账号版本供一次性改密', async () => {
  const input = { email, now: new Date(), verifyHash: (stored: string) => stored === 'reset-hash' };
  await reserveEmailVerificationCode(email, 'reset-owner', 'reset', 60);
  await saveEmailVerificationCode(email, 'reset-owner', 'reset-hash', 'reset', 600);
  expect(await consumeLoginCode(input)).toEqual({ kind: 'invalid' });
  expect(await consumeRegisterCode(input)).toBe(false);
  expect(await consumeResetCode(input)).toEqual({ kind: 'valid', user: { id: 2, username: 'reader', session_version: 4 } });
  expect(await consumeResetCode(input)).toEqual({ kind: 'invalid' });
});

async function expireReservation() {
  await db.exec('UPDATE "EmailVerificationCode" SET pending_until = (CURRENT_TIMESTAMP AT TIME ZONE \'UTC\') - INTERVAL \'1 second\'');
}

test.each(['register', 'login', 'reset'] as const)('%s 预留到期后，旧请求不能覆盖新码或清除新预留', async purpose => {
  expect(await reserveEmailVerificationCode(email, 'old', purpose, 60)).toBe(true);
  expect(await reserveEmailVerificationCode(email, 'blocked', purpose, 60)).toBe(false);
  await expireReservation();
  expect(await reserveEmailVerificationCode(email, 'new', purpose, 60)).toBe(true);
  expect(await saveEmailVerificationCode(email, 'old', 'old-hash', purpose)).toBe(false);
  await releaseEmailVerificationCode(email, 'old', purpose);
  expect(await saveEmailVerificationCode(email, 'new', 'new-hash', purpose)).toBe(true);
  expect(await saveEmailVerificationCode(email, 'old', 'old-hash', purpose)).toBe(false);
  const rows = await db.query<{ code_hash: string; pending_token: string | null }>('SELECT code_hash, pending_token FROM "EmailVerificationCode"');
  expect(rows.rows[0]).toEqual({ code_hash: 'new-hash', pending_token: null });
});

test('同时申请同一邮箱和用途时只有一个请求取得数据库预留', async () => {
  const results = await Promise.all(['A', 'B'].map(token => reserveEmailVerificationCode(email, token, 'login', 60)));
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(await reserveEmailVerificationCode(email, 'register', 'register', 60)).toBe(true);
});

test('已过期的预留即使尚未被取代，也不能发布验证码', async () => {
  await reserveEmailVerificationCode(email, 'old', 'login', 60);
  await expireReservation();
  expect(await saveEmailVerificationCode(email, 'old', 'hash', 'login')).toBe(false);
});

test.each(['register', 'login'] as const)('%s 清除历史预留后新码只能消费一次，旧请求不能重建记录', async purpose => {
  await reserveEmailVerificationCode(email, 'legacy', purpose, 60);
  await expireReservation();
  await db.exec('UPDATE "EmailVerificationCode" SET attempts = 5');
  expect(await reserveEmailVerificationCode(email, 'new', purpose, 60)).toBe(true);
  expect(await saveEmailVerificationCode(email, 'new', 'new-hash', purpose, 600)).toBe(true);
  async function consume(hash: string) {
    const input = { email, now: new Date(), verifyHash: (stored: string) => stored === hash };
    return purpose === 'register' ? consumeRegisterCode(input) : (await consumeLoginCode(input)).kind === 'valid';
  }
  expect(await consume('old-hash')).toBe(false);
  expect(await consume('new-hash')).toBe(true);
  expect(await consume('new-hash')).toBe(false);
  expect(await saveEmailVerificationCode(email, 'legacy', 'old-hash', purpose)).toBe(false);
});

test('重发失败释放预留后，原有未过期的验证码仍可使用', async () => {
  await reserveEmailVerificationCode(email, 'first', 'register', 60);
  await saveEmailVerificationCode(email, 'first', 'first-hash', 'register');
  await reserveEmailVerificationCode(email, 'resend', 'register', 60);
  const input = { email, now: new Date(), verifyHash: (hash: string) => hash === 'first-hash' };
  expect(await consumeRegisterCode(input)).toBe(false);
  await releaseEmailVerificationCode(email, 'resend', 'register');
  expect(await consumeRegisterCode(input)).toBe(true);
});

test('进程中断留下的预留过期后，不会永久阻止原验证码被消费', async () => {
  await reserveEmailVerificationCode(email, 'first', 'register', 60);
  await saveEmailVerificationCode(email, 'first', 'first-hash', 'register');
  await reserveEmailVerificationCode(email, 'abandoned', 'register', 60);
  await expireReservation();
  expect(await consumeRegisterCode({ email, now: new Date(), verifyHash: hash => hash === 'first-hash' })).toBe(true);
});
