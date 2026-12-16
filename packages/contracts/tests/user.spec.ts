import { describe, expect, it } from 'vitest';

import {
  USER_COOKIE_PATH,
  USER_SESSION_COOKIE,
  USER_SHELF_BATCH_MAX,
  UserBatchRemoveWorksBodySchema,
  UserChangePasswordBodySchema,
  UserCheckRegistrationBodySchema,
  UserCodePurposeSchema,
  userContract,
  UserDeleteAccountBodySchema,
  UserEmailSchema,
  UserHistoryListQuerySchema,
  UserLoginBodySchema,
  UserMergeLocalShelfBodySchema,
  UserNicknameSchema,
  UserPasswordSchema,
  UserProfileSchema,
  UserReadingPositionSchema,
  UserRegisterBodySchema,
  UserResetPasswordBodySchema,
  UserSendCodeBodySchema,
  UserSendCodeResponseSchema,
  UserSessionResponseSchema,
  UserShelfListQuerySchema,
  UserShelfReadStatusSchema,
  UserShelfSortSchema,
  UserUpdateProfileBodySchema,
  UserUpsertHistoryBodySchema,
} from '../src/user';

describe('@moelian/contracts/user', () => {
  it('导出单 Cookie 常量与 21 个用户域契约端点', () => {
    expect(USER_SESSION_COOKIE).toBe('moelian_user_session');
    expect(USER_COOKIE_PATH).toBe('/user');
    expect(USER_SHELF_BATCH_MAX).toBe(200);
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
    expect(Object.keys(userContract.shelf).toSorted()).toEqual([
      'add',
      'batchRemove',
      'getWorkState',
      'list',
      'mergeLocal',
      'remove',
    ]);
    expect(Object.keys(userContract.history).toSorted()).toEqual([
      'batchRemove',
      'clear',
      'list',
      'upsert',
    ]);
    expect(Object.keys(userContract).toSorted()).toEqual([
      'auth',
      'deleteAccount',
      'history',
      'me',
      'shelf',
      'updateProfile',
    ]);
  });

  it('校验并规范化用户名、邮箱、昵称、密码与各请求体 Schema', () => {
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

    expect(UserCheckRegistrationBodySchema.parse({ username: 'Reader_1' })).toEqual({
      username: 'reader_1',
    });
    expect(UserCheckRegistrationBodySchema.safeParse({}).success).toBe(false);

    expect(UserSendCodeBodySchema.parse({ email: 'A@Example.com' })).toEqual({
      email: 'a@example.com',
      purpose: 'register',
    });
    expect(UserSendCodeResponseSchema.parse({ resendAfterSeconds: 60 })).toEqual({
      resendAfterSeconds: 60,
    });

    expect(
      UserRegisterBodySchema.parse({
        username: 'Reader_01',
        email: 'Reader@Example.com',
        password: 'Password123',
        code: ' 123456 ',
      }),
    ).toEqual({
      username: 'reader_01',
      email: 'reader@example.com',
      password: 'Password123',
      code: '123456',
    });

    expect(UserLoginBodySchema.parse({ account: '  Reader@Example.com ', password: 'x' })).toEqual({
      account: 'reader@example.com',
      password: 'x',
    });

    expect(
      UserProfileSchema.parse({
        id: 1,
        username: 'reader_01',
        nickname: '墨莲读者',
        email: 'reader@example.com',
      }),
    ).toEqual({
      id: 1,
      username: 'reader_01',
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
  });

  it('校验书架排序、阅读进度位置、分页默认值与批量删除 200 上限', () => {
    expect(UserShelfSortSchema.parse('SAVED_AT')).toBe('SAVED_AT');
    expect(UserShelfSortSchema.parse('LAST_READ')).toBe('LAST_READ');
    expect(UserShelfSortSchema.parse('UPDATED')).toBe('UPDATED');
    expect(UserShelfSortSchema.safeParse('TITLE').success).toBe(false);

    expect(UserShelfReadStatusSchema.parse('UNREAD')).toBe('UNREAD');
    expect(UserShelfReadStatusSchema.parse('READING')).toBe('READING');
    expect(UserShelfReadStatusSchema.parse('UPDATED')).toBe('UPDATED');
    expect(UserShelfReadStatusSchema.safeParse('DONE').success).toBe(false);

    expect(UserShelfListQuerySchema.parse({})).toEqual({
      page: 1,
      limit: 50,
      sort: 'SAVED_AT',
    });
    expect(
      UserShelfListQuerySchema.parse({
        page: '2',
        limit: '200',
        sort: 'UPDATED',
        serialStatus: 'Serializing',
        readStatus: 'UPDATED',
        key: '  百合  ',
      }),
    ).toEqual({
      page: 2,
      limit: 200,
      sort: 'UPDATED',
      serialStatus: 'Serializing',
      readStatus: 'UPDATED',
      key: '百合',
    });
    expect(UserShelfListQuerySchema.safeParse({ limit: '201' }).success).toBe(false);

    expect(UserHistoryListQuerySchema.parse({})).toEqual({
      page: 1,
      limit: 50,
    });
    expect(UserHistoryListQuerySchema.parse({ serialStatus: 'Completed', key: ' 柚子 ' })).toEqual({
      page: 1,
      limit: 50,
      serialStatus: 'Completed',
      key: '柚子',
    });

    expect(
      UserReadingPositionSchema.parse({ kind: 'manga', pageIndex: 3, totalPages: 24 }),
    ).toEqual({ kind: 'manga', pageIndex: 3, totalPages: 24 });
    expect(
      UserReadingPositionSchema.parse({
        kind: 'novel',
        percentage: 0.62,
        anchorIndex: 14,
        offsetRatio: 0.5,
      }),
    ).toEqual({ kind: 'novel', percentage: 0.62, anchorIndex: 14, offsetRatio: 0.5 });
    expect(
      UserReadingPositionSchema.safeParse({
        kind: 'novel',
        percentage: 1.2,
        anchorIndex: 0,
        offsetRatio: 0,
      }).success,
    ).toBe(false);

    expect(
      UserUpsertHistoryBodySchema.parse({
        chapterId: 10,
        position: { kind: 'manga', pageIndex: 0, totalPages: 12 },
      }),
    ).toEqual({
      chapterId: 10,
      position: { kind: 'manga', pageIndex: 0, totalPages: 12 },
    });

    expect(UserBatchRemoveWorksBodySchema.safeParse({ workIds: [] }).success).toBe(false);
    expect(
      UserBatchRemoveWorksBodySchema.safeParse({
        workIds: Array.from({ length: 201 }, (_, index) => index + 1),
      }).success,
    ).toBe(false);
    expect(UserBatchRemoveWorksBodySchema.parse({ workIds: [1, 2] })).toEqual({
      workIds: [1, 2],
    });

    expect(
      UserMergeLocalShelfBodySchema.parse({
        shelfWorkIds: [1, 2],
        histories: [
          {
            workId: 1,
            chapterId: 10,
            position: { kind: 'manga', pageIndex: 1, totalPages: 20 },
            clientUpdatedAt: '2026-12-17T00:00:00.000Z',
          },
        ],
      }),
    ).toMatchObject({ shelfWorkIds: [1, 2] });
  });
});
