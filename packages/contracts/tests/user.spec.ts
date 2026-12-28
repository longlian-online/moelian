import { describe, expect, it } from 'vitest';

import {
  computeHasNewChapter,
  USER_AVATAR_MAX_BYTES,
  USER_AVATAR_MIN_SIDE,
  USER_AVATAR_SIDE,
  USER_COOKIE_PATH,
  USER_SESSION_COOKIE,
  USER_SHELF_BATCH_MAX,
  USER_SHELF_PAGE_LIMIT,
  UserAvatarUpdateBodySchema,
  UserAvatarUploadBodySchema,
  UserBatchRemoveWorksBodySchema,
  UserChangePasswordBodySchema,
  UserCheckRegistrationBodySchema,
  UserCodePurposeSchema,
  userContract,
  UserDeleteAccountBodySchema,
  UserEmailSchema,
  UserHistoryListQuerySchema,
  UserLoginBodySchema,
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
  UserShelfSort,
  UserShelfSortSchema,
  UserUpdateProfileBodySchema,
  UserUpsertHistoryBodySchema,
} from '../src/user';

describe('@moelian/contracts/user', () => {
  it('导出单 Cookie 常量与 36 个用户域契约端点', () => {
    expect(USER_SESSION_COOKIE).toBe('moelian_user_session');
    expect(USER_COOKIE_PATH).toBe('/user');
    expect(USER_AVATAR_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(USER_AVATAR_MIN_SIDE).toBe(128);
    expect(USER_AVATAR_SIDE).toBe(512);
    expect(USER_SHELF_PAGE_LIMIT).toBe(20);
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
      'remove',
    ]);
    expect(Object.keys(userContract.history).toSorted()).toEqual(['batchRemove', 'list', 'upsert']);
    expect(Object.keys(userContract.recommendations).toSorted()).toEqual(['dismiss', 'feed']);
    expect(Object.keys(userContract.submissions).toSorted()).toEqual([
      'bindCover',
      'commitUpload',
      'create',
      'createCoverUpload',
      'edit',
      'initUpload',
      'list',
      'presignUpload',
      'preview',
      'removeChapter',
      'submit',
      'takeDownWork',
      'withdraw',
    ]);
    expect(Object.keys(userContract).toSorted()).toEqual([
      'auth',
      'createAvatarUpload',
      'deleteAccount',
      'history',
      'me',
      'recommendations',
      'shelf',
      'submissions',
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
    expect(UserAvatarUploadBodySchema.parse({ size: 256, ext: 'png' })).toEqual({
      size: 256,
      ext: 'png',
    });
    expect(UserAvatarUploadBodySchema.safeParse({ size: 256, ext: 'jpg' }).success).toBe(false);
    expect(UserAvatarUploadBodySchema.safeParse({ size: USER_AVATAR_MAX_BYTES }).success).toBe(
      false,
    );
    expect(UserAvatarUpdateBodySchema.parse({ resourceId: 8 })).toEqual({ resourceId: 8 });
  });

  it('校验书架排序、阅读进度位置、分页默认值与批量删除 200 上限', () => {
    expect(UserShelfSortSchema.parse(UserShelfSort.SAVED_AT)).toBe(UserShelfSort.SAVED_AT);
    expect(UserShelfSortSchema.parse(UserShelfSort.LAST_READ)).toBe(UserShelfSort.LAST_READ);
    expect(UserShelfSortSchema.parse(UserShelfSort.UPDATED)).toBe(UserShelfSort.UPDATED);
    expect(UserShelfSortSchema.safeParse('TITLE').success).toBe(false);

    expect(UserShelfListQuerySchema.parse({})).toEqual({
      page: 1,
      limit: USER_SHELF_PAGE_LIMIT,
      sort: UserShelfSort.SAVED_AT,
    });
    expect(
      UserShelfListQuerySchema.parse({
        page: '2',
        limit: '200',
        contentType: 'Manga',
        sort: 'UPDATED',
      }),
    ).toEqual({
      page: 2,
      limit: 200,
      contentType: 'Manga',
      sort: 'UPDATED',
    });
    expect(UserShelfListQuerySchema.safeParse({ limit: '201' }).success).toBe(false);

    expect(UserHistoryListQuerySchema.parse({})).toEqual({
      page: 1,
      limit: USER_SHELF_PAGE_LIMIT,
    });
    expect(UserHistoryListQuerySchema.parse({ contentType: 'Novel' })).toEqual({
      page: 1,
      limit: USER_SHELF_PAGE_LIMIT,
      contentType: 'Novel',
    });

    expect(computeHasNewChapter('2026-12-17T08:00:00.000Z', '2026-12-17T07:00:00.000Z')).toBe(true);
    expect(
      computeHasNewChapter(
        new Date('2026-12-17T08:00:00.000Z'),
        new Date('2026-12-17T08:00:00.000Z'),
      ),
    ).toBe(false);
    expect(computeHasNewChapter('2026-12-17T08:00:00.000Z', null)).toBe(false);
    expect(computeHasNewChapter(null, '2026-12-17T07:00:00.000Z')).toBe(false);
    expect(computeHasNewChapter('invalid', '2026-12-17T07:00:00.000Z')).toBe(false);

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
      UserReadingPositionSchema.safeParse({
        kind: 'manga',
        pageIndex: 2_147_483_648,
        totalPages: 10,
      }).success,
    ).toBe(false);
    expect(
      UserReadingPositionSchema.safeParse({
        kind: 'novel',
        percentage: 0.5,
        anchorIndex: 2_147_483_648,
        offsetRatio: 0.5,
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
  });
});
