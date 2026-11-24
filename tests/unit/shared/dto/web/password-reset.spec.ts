import { expect, test } from 'vitest';
import { ResetPasswordReq, VerifyResetEmailReq } from '~/shared/dto/web/password-reset';

const input = { email: 'reader@example.com', credential: 'a'.repeat(64), password: 'ResetExample123' };
test('重置密码需要已验证凭证，不能用邮箱或登录码直接改密', () => {
  expect(ResetPasswordReq.parse(input)).toEqual(input);
  expect(ResetPasswordReq.safeParse({ ...input, credential: undefined, code: '123456' }).success).toBe(false);
  expect(VerifyResetEmailReq.safeParse({ email: input.email, code: '123456' }).success).toBe(true);
  expect(VerifyResetEmailReq.safeParse({ email: input.email, code: '12345' }).success).toBe(false);
});
test.each(['short1', 'abcdefgh', '12345678', 'Example 123', 'Abc123中文', 'Abc123。', 'Ａbc12345', 'Abc123😀'])('拒绝不符合新密码规则的输入 %s', password => {
  expect(ResetPasswordReq.safeParse({ ...input, password }).success).toBe(false);
});
test('找回密码支持英文符号，仍要求字母和数字', () => {
  expect(ResetPasswordReq.safeParse({ ...input, password: 'Abc123!@#' }).success).toBe(true);
});
