import { describe, expect, it } from 'vitest';

import {
  ReaderEmailSchema,
  ReaderLoginBodySchema,
  ReaderPasswordSchema,
  ReaderRegisterBodySchema,
  ReaderUsernameSchema,
} from '../src/reader';

describe('读者账号校验', () => {
  it('邮箱和用户名统一为小写，限制用户名字符', () => {
    expect(ReaderEmailSchema.parse(' Reader@Example.Com ')).toBe('reader@example.com');
    expect(ReaderUsernameSchema.parse(' Reader_2026 ')).toBe('reader_2026');
    expect(ReaderUsernameSchema.safeParse('中文名').success).toBe(false);
    expect(ReaderUsernameSchema.safeParse('reader@example').success).toBe(false);
  });

  it.each([
    '含中文Reader2026password',
    'PasswordWith。Symbol',
    'aB3!dE5',
    'A'.repeat(65),
    'Password With Space',
  ])('拒绝不合规则的密码：%s', (password) => {
    expect(ReaderPasswordSchema.safeParse(password).success).toBe(false);
  });

  it('允许半角符号、保留密码原文，验证码要求六位', () => {
    const password = 'Reader!@#$%^&*()2026';
    expect(ReaderPasswordSchema.parse(password)).toBe(password);
    const body = { username: 'reader', email: 'reader@example.com', password, code: '001234' };
    expect(ReaderRegisterBodySchema.parse(body).code).toBe('001234');
    expect(ReaderRegisterBodySchema.safeParse({ ...body, code: '12345' }).success).toBe(false);
  });

  it('登录接受短密码输入，注册要求至少 8 个字符', () => {
    const login = { identifier: 'reader', password: 'aB3!dE5' };
    expect(ReaderLoginBodySchema.parse(login)).toEqual(login);
    expect(ReaderLoginBodySchema.safeParse({ ...login, password: '' }).success).toBe(false);
    expect(
      ReaderRegisterBodySchema.safeParse({
        username: 'reader',
        email: 'reader@example.com',
        password: login.password,
        code: '001234',
      }).success,
    ).toBe(false);
  });
});
