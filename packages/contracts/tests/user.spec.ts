import { describe, expect, it } from 'vitest';

import {
  UserEmailSchema,
  UserLoginBodySchema,
  UserPasswordSchema,
  UserRegisterBodySchema,
  UserUsernameSchema,
} from '../src/user';

describe('用户账号校验', () => {
  it('邮箱和用户名统一为小写，限制用户名字符', () => {
    expect(UserEmailSchema.parse(' User@Example.Com ')).toBe('user@example.com');
    expect(UserUsernameSchema.parse(' User_2026 ')).toBe('user_2026');
    expect(UserUsernameSchema.safeParse('中文名').success).toBe(false);
    expect(UserUsernameSchema.safeParse('user@example').success).toBe(false);
  });

  it.each([
    '含中文User2026password',
    'PasswordWith。Symbol',
    'aB3!dE5',
    'A'.repeat(65),
    'Password With Space',
  ])('拒绝不合规则的密码：%s', (password) => {
    expect(UserPasswordSchema.safeParse(password).success).toBe(false);
  });

  it('允许半角符号、保留密码原文，验证码要求六位', () => {
    const password = 'User!@#$%^&*()2026';
    expect(UserPasswordSchema.parse(password)).toBe(password);
    const body = { username: 'user_one', email: 'user@example.com', password, code: '001234' };
    expect(UserRegisterBodySchema.parse(body).code).toBe('001234');
    expect(UserRegisterBodySchema.safeParse({ ...body, code: '12345' }).success).toBe(false);
  });

  it('登录接受短密码输入，注册要求至少 8 个字符', () => {
    const login = { identifier: 'user_one', password: 'aB3!dE5' };
    expect(UserLoginBodySchema.parse(login)).toEqual(login);
    expect(UserLoginBodySchema.safeParse({ ...login, password: '' }).success).toBe(false);
    expect(
      UserRegisterBodySchema.safeParse({
        username: 'user_one',
        email: 'user@example.com',
        password: login.password,
        code: '001234',
      }).success,
    ).toBe(false);
  });
});
