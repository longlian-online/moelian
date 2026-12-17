import { describe, expect, it } from 'vitest';

import {
  USER_AVATAR_MAX_BYTES,
  USER_AVATAR_MIN_SIDE,
  USER_AVATAR_SIDE,
  USER_COOKIE_PATH,
  USER_SESSION_COOKIE,
  UserAvatarUpdateBodySchema,
  UserAvatarUploadBodySchema,
  UserChangePasswordBodySchema,
  UserCheckRegistrationBodySchema,
  UserCodePurposeSchema,
  userContract,
  UserDeleteAccountBodySchema,
  UserEmailSchema,
  UserLoginBodySchema,
  UserNicknameSchema,
  UserPasswordSchema,
  UserProfileSchema,
  UserRegisterBodySchema,
  UserResetPasswordBodySchema,
  UserSendCodeBodySchema,
  UserSendCodeResponseSchema,
  UserSessionResponseSchema,
  UserUpdateProfileBodySchema,
} from '../src/user';

describe('@moelian/contracts/user', () => {
  it('导出单 Cookie 常量与 14 个用户域契约端点', () => {
    expect(USER_SESSION_COOKIE).toBe('moelian_user_session');
    expect(USER_COOKIE_PATH).toBe('/user');
    expect(USER_AVATAR_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(USER_AVATAR_MIN_SIDE).toBe(128);
    expect(USER_AVATAR_SIDE).toBe(512);
    expect(Object.keys(userContract.auth).toSorted()).toEqual([
      'changePassword',
      'checkRegistration',
      'login',
      'logout',
      'register',
      'resetPassword',
      'sendCode',
      'session',
    ]);
    expect(Object.keys(userContract).toSorted()).toEqual([
      'auth',
      'createAvatarUpload',
      'deleteAccount',
      'me',
      'removeAvatar',
      'updateAvatar',
      'updateProfile',
    ]);
  });

  it('校验并规范化邮箱、昵称、密码与各请求体 Schema', () => {
    expect(UserEmailSchema.parse('  Reader@Example.COM  ')).toBe('reader@example.com');
    expect(UserEmailSchema.safeParse('not-an-email').success).toBe(false);

    expect(UserNicknameSchema.parse('  墨莲读者_01  ')).toBe('墨莲读者_01');
    expect(UserNicknameSchema.safeParse('   ').success).toBe(false);
    expect(UserNicknameSchema.safeParse('a'.repeat(25)).success).toBe(false);
    expect(UserNicknameSchema.safeParse('bad\u0007nick').success).toBe(false);

    expect(UserPasswordSchema.parse('Password1!@#')).toBe('Password1!@#');
    expect(UserPasswordSchema.safeParse('short7!').success).toBe(false);
    expect(UserPasswordSchema.safeParse('with space1').success).toBe(false);
    expect(UserPasswordSchema.safeParse('中文密码1234').success).toBe(false);

    expect(UserCodePurposeSchema.parse('register')).toBe('register');
    expect(UserCodePurposeSchema.parse('reset_password')).toBe('reset_password');
    expect(UserCodePurposeSchema.safeParse('REGISTER').success).toBe(false);

    expect(UserCheckRegistrationBodySchema.parse({ email: '  Reader@Example.COM ' })).toEqual({
      email: 'reader@example.com',
    });
    expect(UserCheckRegistrationBodySchema.safeParse({}).success).toBe(false);
    expect(UserCheckRegistrationBodySchema.safeParse({ email: 'not-an-email' }).success).toBe(
      false,
    );

    expect(UserSendCodeBodySchema.parse({ email: 'A@Example.com' })).toEqual({
      email: 'a@example.com',
      purpose: 'register',
    });
    expect(UserSendCodeResponseSchema.parse({ resendAfterSeconds: 60 })).toEqual({
      resendAfterSeconds: 60,
    });

    expect(
      UserRegisterBodySchema.parse({
        email: 'Reader@Example.com',
        password: 'Password123',
        code: ' 123456 ',
      }),
    ).toEqual({
      email: 'reader@example.com',
      password: 'Password123',
      code: '123456',
    });

    expect(UserLoginBodySchema.parse({ account: '  Reader@Example.com ', password: 'x' })).toEqual({
      account: 'reader@example.com',
      password: 'x',
    });
    expect(UserLoginBodySchema.safeParse({ account: 'not-an-email', password: 'x' }).success).toBe(
      false,
    );

    expect(
      UserProfileSchema.parse({
        id: 1,
        nickname: '墨莲读者',
        email: 'reader@example.com',
      }),
    ).toEqual({
      id: 1,
      nickname: '墨莲读者',
      email: 'reader@example.com',
    });
    expect(UserSessionResponseSchema.parse(null)).toBeNull();

    expect(
      UserChangePasswordBodySchema.safeParse({
        currentPassword: 'Password123',
        newPassword: 'Password123',
      }).success,
    ).toBe(false);

    expect(
      UserResetPasswordBodySchema.parse({
        email: 'a@example.com',
        code: '654321',
        newPassword: 'Password456',
      }),
    ).toMatchObject({ code: '654321' });
    expect(UserUpdateProfileBodySchema.parse({ nickname: '  新名字 ' })).toEqual({
      nickname: '新名字',
    });
    expect(UserDeleteAccountBodySchema.parse({ currentPassword: 'Password123' })).toEqual({
      currentPassword: 'Password123',
    });
    expect(UserAvatarUploadBodySchema.parse({ size: 256 })).toEqual({ size: 256 });
    expect(UserAvatarUploadBodySchema.safeParse({ size: USER_AVATAR_MAX_BYTES }).success).toBe(
      false,
    );
    expect(UserAvatarUpdateBodySchema.parse({ resourceId: 8 })).toEqual({ resourceId: 8 });
  });
});
