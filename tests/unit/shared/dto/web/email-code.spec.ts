import { expect, test } from 'vitest';
import { SendRegisterCodeReq } from '#shared/dto/web/email-code';

test('邮箱仅去首尾空格，保留大小写', () => {
  expect(SendRegisterCodeReq.parse({ email: '  User@Example.com  ' }).email).toBe('User@Example.com');
});

test('拒绝含内部空格或无效格式的邮箱', () => {
  expect(SendRegisterCodeReq.safeParse({ email: 'User @Example.com' }).success).toBe(false);
  expect(SendRegisterCodeReq.safeParse({ email: 'not-an-email' }).success).toBe(false);
});
