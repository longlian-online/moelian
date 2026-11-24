import { expect, test } from 'vitest';
import { RegisterReq, ReaderUsernameSchema, VerifyRegisterEmailReq } from '#shared/dto/web/register';

const valid = { email: ' User@Example.com ', credential: 'a'.repeat(64), username: 'Alice__', password: 'hello123!' };

test('邮箱保留大小写并只去首尾空格，用户名必填', () => {
  expect(RegisterReq.parse(valid).email).toBe('User@Example.com');
  expect(RegisterReq.safeParse({ ...valid, username: '' }).success).toBe(false);
});

test('只接受六位数字验证码', () => {
  expect(VerifyRegisterEmailReq.safeParse({ email: valid.email, code: '12345' }).success).toBe(false);
  expect(VerifyRegisterEmailReq.safeParse({ email: valid.email, code: 'abcdef' }).success).toBe(false);
});

test('读者用户名独立规则允许纯数字且保留大小写', () => {
  for (const username of ['123', 'Alice', 'alice', 'A_1', 'a'.repeat(12)]) expect(ReaderUsernameSchema.parse(username)).toBe(username);
  for (const username of ['ab', 'a'.repeat(13), '中文名', 'a-b', ' a12']) expect(ReaderUsernameSchema.safeParse(username).success).toBe(false);
  expect(RegisterReq.safeParse({ ...valid, credential: undefined, code: '123456' }).success).toBe(false);
});

test('新密码要求字母、数字、8–64 位且无空白', () => {
  for (const password of ['abcdefg1', 'ABCdef12!', 'hello123!']) {
    expect(RegisterReq.safeParse({ ...valid, password }).success).toBe(true);
  }
  for (const password of ['abcdefg', '12345678', 'abc 12345', 'abc\t12345', 'abc1234', 'a'.repeat(64) + '1']) {
    expect(RegisterReq.safeParse({ ...valid, password }).success).toBe(false);
  }
});

test('注册拒绝中文与中文标点，混入英文和数字也不放行', () => {
  for (const password of ['中文密码测试12', 'Abc123中文', 'Abc123。', 'Ａbc12345', 'Abc123😀']) {
    const result = RegisterReq.safeParse({ ...valid, password });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].message).toContain('密码不能包含中文或中文符号');
  }
});
