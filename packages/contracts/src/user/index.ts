// 路由与 Cookie Path 不变量：/public/* 永不读登录态且可缓存，所有读者认证端点统一归口 /user/* 匹配 Path=/user。
import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { authBase, userBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import { rateLimit } from '../rate-limit-meta.ts';
import { userRecommendationsContract } from './recommendations.ts';
import {
  UserAvatarUpdateBodySchema,
  UserAvatarUpdateOutputSchema,
  UserAvatarUploadBodySchema,
  UserAvatarUploadOutputSchema,
  UserChangePasswordBodySchema,
  UserCheckRegistrationBodySchema,
  UserDeleteAccountBodySchema,
  UserLoginBodySchema,
  UserProfileSchema,
  UserRegisterBodySchema,
  UserRegistrationConflictsSchema,
  UserResetPasswordBodySchema,
  UserSendCodeBodySchema,
  UserSendCodeResponseSchema,
  UserSessionResponseSchema,
  UserUpdateProfileBodySchema,
} from './schemas.ts';
import { userHistoryContract, userShelfContract } from './shelf.ts';

const USER_BODY_MAX_BYTES = 4 * 1024;

const registrationConflictError = {
  ...DOMAIN_ERRORS.USER_ACCOUNT_CONFLICT,
  data: UserRegistrationConflictsSchema,
};

const checkRegistration = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/register/check',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '检查邮箱是否已被注册',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 60, maxRequests: 30, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .input(z.object({ body: UserCheckRegistrationBodySchema }))
  .output(UserRegistrationConflictsSchema);

const sendCode = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/code',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '申请邮箱验证码（受理后异步发送）',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      label: '发送邮箱验证码',
      featured: true,
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 5, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({
    USER_ACCOUNT_CONFLICT: registrationConflictError,
    USER_MAIL_DAILY_LIMIT: DOMAIN_ERRORS.USER_MAIL_DAILY_LIMIT,
  })
  .input(z.object({ body: UserSendCodeBodySchema }))
  .output(UserSendCodeResponseSchema);

const register = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/register',
      inputStructure: 'detailed',
      successStatus: 201,
      tags: ['User'],
      summary: '读者账号注册',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 10, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({
    USER_CODE_INVALID: DOMAIN_ERRORS.USER_CODE_INVALID,
    USER_ACCOUNT_CONFLICT: registrationConflictError,
  })
  .input(z.object({ body: UserRegisterBodySchema }))
  .output(UserProfileSchema);

const login = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/login',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '读者账号登录并下发会话 Cookie',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 10, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({ INVALID_CREDENTIALS: DOMAIN_ERRORS.INVALID_CREDENTIALS })
  .input(z.object({ body: UserLoginBodySchema }))
  .output(UserProfileSchema);

const session = authBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/auth/session',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '恢复读者会话，游客或失效会话返回 null',
      spec: (current): typeof current => ({
        ...current,
        security: [{}, { userSessionCookie: [] }],
      }),
    }),
  )
  .output(UserSessionResponseSchema);

const logout = userBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/logout',
      inputStructure: 'detailed',
      successStatus: 204,
      tags: ['User'],
      summary: '退出当前设备登录并清理会话 Cookie',
    }),
  )
  .output(z.void());

const resetPassword = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/password/reset',
      inputStructure: 'detailed',
      successStatus: 204,
      tags: ['User'],
      summary: '通过邮箱验证码重置密码并吊销全部设备会话',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 10, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({ USER_CODE_INVALID: DOMAIN_ERRORS.USER_CODE_INVALID })
  .input(z.object({ body: UserResetPasswordBodySchema }))
  .output(z.void());

const changePassword = userBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/password/change',
      inputStructure: 'detailed',
      successStatus: 204,
      tags: ['User'],
      summary: '验证原密码后修改密码并吊销全部设备会话',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 10, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({ CURRENT_PASSWORD_INVALID: DOMAIN_ERRORS.CURRENT_PASSWORD_INVALID })
  .input(z.object({ body: UserChangePasswordBodySchema }))
  .output(z.void());

const me = userBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/me',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '获取当前登录读者资料',
    }),
  )
  .output(UserProfileSchema);

const updateProfile = userBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/user/me',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '修改当前登录读者昵称',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 60, maxRequests: 20, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .input(z.object({ body: UserUpdateProfileBodySchema }))
  .output(UserProfileSchema);

const deleteAccount = userBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/me/delete',
      inputStructure: 'detailed',
      successStatus: 204,
      tags: ['User'],
      summary: '验证原密码后软删除注销当前读者账号并吊销全部会话',
    }),
    bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 5, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({ CURRENT_PASSWORD_INVALID: DOMAIN_ERRORS.CURRENT_PASSWORD_INVALID })
  .input(z.object({ body: UserDeleteAccountBodySchema }))
  .output(z.void());

const avatarRoute = (path: `/user/${string}`, summary: string) =>
  userBase
    .meta(
      openapi({
        method: 'POST',
        path,
        summary,
        inputStructure: 'detailed',
        tags: ['User'],
      }),
      bodyLimit({ maxBytes: USER_BODY_MAX_BYTES }),
      rateLimit({
        defaultRule: {
          enabled: true,
          perIp: { windowSeconds: 60, maxRequests: 15, blockSeconds: 0 },
          globalHourlyBudget: null,
        },
      }),
    )
    .errors({
      RESOURCE_INVALID: DOMAIN_ERRORS.RESOURCE_INVALID,
      RESOURCE_NOT_UPLOADED: DOMAIN_ERRORS.RESOURCE_NOT_UPLOADED,
    });

const createAvatarUpload = avatarRoute(
  '/user/avatar/upload',
  '为当前用户签发 WebP 或 PNG 头像上传地址',
)
  .input(z.object({ body: UserAvatarUploadBodySchema }))
  .output(UserAvatarUploadOutputSchema);

const updateAvatar = avatarRoute('/user/avatar/update', '校验上传并更换本人头像')
  .input(z.object({ body: UserAvatarUpdateBodySchema }))
  .output(UserAvatarUpdateOutputSchema);

export const userContract = {
  auth: {
    checkRegistration,
    sendCode,
    register,
    login,
    session,
    logout,
    resetPassword,
    changePassword,
  },
  me,
  updateProfile,
  deleteAccount,
  createAvatarUpload,
  updateAvatar,
  shelf: userShelfContract,
  history: userHistoryContract,
  recommendations: userRecommendationsContract,
};

export * from './recommendations.ts';
export * from './schemas.ts';
export * from './shelf-schemas.ts';
