import { expect, test } from 'vitest';
import { RegisterReq } from '#shared/dto/web/register';

const valid = { email: ' User@Example.com ', code: '012345', username: 'Alice__', password: 'hello123!' };

test('邮箱保留大小写并只去首尾空格，用户名必填', () => {
  expect(RegisterReq.parse(valid).email).toBe('User@Example.com');
  expect(RegisterReq.safeParse({ ...valid, username: '' }).success).toBe(false);
});

test('只接受六位数字验证码', () => {
  expect(RegisterReq.safeParse({ ...valid, code: '12345' }).success).toBe(false);
  expect(RegisterReq.safeParse({ ...valid, code: 'abcdef' }).success).toBe(false);
});

test('新密码要求字母、数字、8–64 位且无空白', () => {
  for (const password of ['abcdefg1', 'ABCdef12!', 'hello123!']) {
    expect(RegisterReq.safeParse({ ...valid, password }).success).toBe(true);
  }
  for (const password of ['abcdefg', '12345678', 'abc 12345', 'abc\t12345', 'abc1234', 'a'.repeat(64) + '1']) {
    expect(RegisterReq.safeParse({ ...valid, password }).success).toBe(false);
  }
});
