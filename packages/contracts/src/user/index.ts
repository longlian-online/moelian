import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { authBase, publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import {
  UserAuthResponseSchema,
  UserChangePasswordBodySchema,
  UserCodeBodySchema,
  UserCodeResponseSchema,
  UserCodeStatusSchema,
  UserLoginBodySchema,
  UserProfileSchema,
  UserRegisterBodySchema,
  UserRegistrationCheckBodySchema,
  UserRegistrationConflictsSchema,
  UserResetPasswordBodySchema,
} from './schemas.ts';

const registrationConflict = {
  ...DOMAIN_ERRORS.USER_ACCOUNT_CONFLICT,
  data: UserRegistrationConflictsSchema,
};

const checkRegistration = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/register/check',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '检查用户名和邮箱是否已注册',
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .input(z.object({ body: UserRegistrationCheckBodySchema }))
  .output(UserRegistrationConflictsSchema);

const sendCode = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/code',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '提交邮箱验证码发送请求',
      successStatus: 202,
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({ USER_ACCOUNT_CONFLICT: registrationConflict })
  .input(z.object({ body: UserCodeBodySchema }))
  .output(UserCodeResponseSchema);

const codeStatus = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/code/status',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '查询邮箱验证码发送状态',
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .input(z.object({ body: UserCodeResponseSchema.pick({ requestId: true }) }))
  .output(UserCodeStatusSchema);

const register = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/register',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '用户注册',
      successStatus: 201,
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({
    USER_CODE_INVALID: DOMAIN_ERRORS.USER_CODE_INVALID,
    USER_ACCOUNT_CONFLICT: registrationConflict,
  })
  .input(z.object({ body: UserRegisterBodySchema }))
  .output(UserProfileSchema);

const resetPassword = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/password/reset',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '使用邮箱验证码重置密码并撤销全部会话',
      successStatus: 204,
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({ USER_CODE_INVALID: DOMAIN_ERRORS.USER_CODE_INVALID })
  .input(z.object({ body: UserResetPasswordBodySchema }))
  .output(z.void());

const changePassword = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/password/change',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '验证原密码后修改密码并撤销全部会话',
      successStatus: 204,
      spec: (current) => ({ ...current, security: [{ userAccessCookie: [] }] }),
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({ CURRENT_PASSWORD_INVALID: DOMAIN_ERRORS.CURRENT_PASSWORD_INVALID })
  .input(z.object({ body: UserChangePasswordBodySchema }))
  .output(z.void());

const login = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/login',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '用户登录',
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({ INVALID_CREDENTIALS: DOMAIN_ERRORS.INVALID_CREDENTIALS })
  .input(z.object({ body: UserLoginBodySchema }))
  .output(UserAuthResponseSchema);

export const USER_ACCESS_COOKIE = 'moelian_user_access';
export const USER_REFRESH_COOKIE = 'moelian_user_refresh';

const refresh = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/refresh',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '轮换用户刷新令牌并签发访问令牌',
      spec: (current) => ({ ...current, security: [{ userRefreshCookie: [] }] }),
    }),
  )
  .output(UserAuthResponseSchema);

const session = authBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/auth/session',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '恢复用户会话，游客返回空值',
      spec: (current): typeof current => ({
        ...current,
        security: [{}, { userAccessCookie: [] }, { userRefreshCookie: [] }],
      }),
    }),
  )
  .output(UserAuthResponseSchema.nullable());

const me = authBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/me',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '当前用户',
      spec: (current) => ({
        ...current,
        security: [{ userAccessCookie: [] }],
      }),
    }),
  )
  .output(UserAuthResponseSchema);

const logout = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/logout',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '用户退出登录',
      successStatus: 204,
      spec: (current) => ({ ...current, security: [{ userRefreshCookie: [] }] }),
    }),
  )
  .output(z.void());

export const userContract = {
  checkRegistration,
  sendCode,
  codeStatus,
  register,
  resetPassword,
  changePassword,
  login,
  refresh,
  session,
  me,
  logout,
};

export * from './schemas.ts';
