import { expect, test } from 'vitest';
import { SessionCreateReq } from '#shared/dto/session';

test('登录接受注册允许的 18 位用户名和 64 位密码', () => {
  expect(SessionCreateReq.safeParse({
    username: 'a'.repeat(18),
    password: 'a'.repeat(63) + '1',
  }).success).toBe(true);
});

test('登录仍拒绝空值和超长输入', () => {
  for (const input of [
    { username: '', password: 'abc12345' },
    { username: 'a'.repeat(19), password: 'abc12345' },
    { username: 'validname', password: '' },
    { username: 'validname', password: 'a'.repeat(65) },
  ]) {
    expect(SessionCreateReq.safeParse(input).success).toBe(false);
  }
});

test('登录不重新强制新密码复杂度，旧账号仍可输入原密码', () => {
  expect(SessionCreateReq.safeParse({ username: 'oldadmin', password: 'oldpass' }).success).toBe(true);
});
