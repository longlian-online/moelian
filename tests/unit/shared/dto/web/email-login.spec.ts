import { expect, test } from 'vitest';
import { EmailLoginReq, SendLoginCodeReq } from '#shared/dto/web/email-login';

test('登录邮箱保留大小写，仅去首尾空格', () => {
  expect(SendLoginCodeReq.parse({ email: ' User@Example.com ' }).email).toBe('User@Example.com');
  expect(EmailLoginReq.parse({ email: ' User@Example.com ', code: '012345' }).email).toBe('User@Example.com');
});

test('登录码必须是六位数字', () => {
  expect(EmailLoginReq.safeParse({ email: 'User@Example.com', code: '12345' }).success).toBe(false);
  expect(EmailLoginReq.safeParse({ email: 'User@Example.com', code: '1234567' }).success).toBe(false);
});
