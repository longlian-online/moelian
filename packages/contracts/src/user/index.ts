import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { authBase, publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import {
  UserAuthResponseSchema,
  UserCodeBodySchema,
  UserCodeResponseSchema,
  UserLoginBodySchema,
  UserProfileSchema,
  UserRegisterBodySchema,
  UserRegistrationCheckBodySchema,
  UserRegistrationConflictsSchema,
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
      summary: '发送注册验证码',
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({ USER_ACCOUNT_CONFLICT: registrationConflict })
  .input(z.object({ body: UserCodeBodySchema }))
  .output(UserCodeResponseSchema);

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
  .output(UserAuthResponseSchema);

const login = publicBase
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
        security: [{ bearerAuth: [] }],
      }),
    }),
  )
  .output(UserProfileSchema);

const logout = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/auth/logout',
      inputStructure: 'detailed',
      tags: ['User'],
      summary: '用户退出登录',
      successStatus: 204,
      spec: (current) => ({
        ...current,
        security: [{ bearerAuth: [] }],
      }),
    }),
  )
  .output(z.void());

export const userContract = { checkRegistration, sendCode, register, login, me, logout };

export * from './schemas.ts';
