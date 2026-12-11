import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { authBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import {
  ReaderCodeBodySchema,
  ReaderCodeResponseSchema,
  ReaderLoginBodySchema,
  ReaderProfileSchema,
  ReaderRegisterBodySchema,
  ReaderRegistrationCheckBodySchema,
  ReaderRegistrationConflictsSchema,
} from './schemas.ts';

const registrationConflict = {
  ...DOMAIN_ERRORS.READER_ACCOUNT_CONFLICT,
  data: ReaderRegistrationConflictsSchema,
};

const checkRegistration = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/register/check',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '检查用户名和邮箱是否已注册',
    }),
    bodyLimit({ maxBytes: 4096 }),
  )
  .input(z.object({ body: ReaderRegistrationCheckBodySchema }))
  .output(ReaderRegistrationConflictsSchema);

const sendCode = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/code',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '发送注册验证码',
    }),
    bodyLimit({ maxBytes: 4096 }),
  )
  .errors({ READER_ACCOUNT_CONFLICT: registrationConflict })
  .input(z.object({ body: ReaderCodeBodySchema }))
  .output(ReaderCodeResponseSchema);

const register = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/register',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '读者注册',
      successStatus: 201,
    }),
    bodyLimit({ maxBytes: 4096 }),
  )
  .errors({
    READER_CODE_INVALID: DOMAIN_ERRORS.READER_CODE_INVALID,
    READER_ACCOUNT_CONFLICT: registrationConflict,
  })
  .input(z.object({ body: ReaderRegisterBodySchema }))
  .output(ReaderProfileSchema);

const login = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/login',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '读者登录',
    }),
    bodyLimit({ maxBytes: 4096 }),
  )
  .errors({ INVALID_CREDENTIALS: DOMAIN_ERRORS.INVALID_CREDENTIALS })
  .input(z.object({ body: ReaderLoginBodySchema }))
  .output(ReaderProfileSchema);

const me = authBase
  .meta(
    openapi({
      method: 'GET',
      path: '/reader/me',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '当前读者',
    }),
  )
  .output(ReaderProfileSchema);

const logout = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/logout',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '读者退出登录',
      successStatus: 204,
    }),
  )
  .output(z.void());

export const readerContract = { checkRegistration, sendCode, register, login, me, logout };

export * from './schemas.ts';
