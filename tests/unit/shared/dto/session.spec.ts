import { expect, test } from 'vitest';
import { SessionCreateReq, ReaderPasswordLoginReq } from '#shared/dto/session';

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

test('读者登录支持英文字母、数字、英文符号及原有短密码', () => {
  for (const password of ['oldpass', '12345678', 'Abc123!@#$%^&*()_+-=[]{};:,.<>/?|', 'A1' + '!'.repeat(62)]) {
    expect(ReaderPasswordLoginReq.safeParse({ username: 'reader', password }).success).toBe(true);
  }
  expect(ReaderPasswordLoginReq.safeParse({ username: 'reader', password: 'A1' + '!'.repeat(63) }).success).toBe(false);
});

test.each(['中文密码测试12', 'Abc123中文', 'Abc123。', 'Abc123，', 'Ａbc12345', 'Abc123😀', 'Abc12345\n', 'Abc12345\u2028'])('读者登录拒绝中文、全角字符、表情及换行 %s', password => {
  const result = ReaderPasswordLoginReq.safeParse({ username: 'reader', password });
  expect(result.success).toBe(false);
  if (!result.success) expect(result.error.issues[0].message).toContain('密码不能包含中文或中文符号');
});
