import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { authBase, publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import {
  ReaderAuthResponseSchema,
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

const checkRegistration = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/register/check',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '检查用户名和邮箱是否已注册',
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .input(z.object({ body: ReaderRegistrationCheckBodySchema }))
  .output(ReaderRegistrationConflictsSchema);

const sendCode = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/code',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '发送注册验证码',
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({ READER_ACCOUNT_CONFLICT: registrationConflict })
  .input(z.object({ body: ReaderCodeBodySchema }))
  .output(ReaderCodeResponseSchema);

const register = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/register',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '读者注册',
      successStatus: 201,
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({
    READER_CODE_INVALID: DOMAIN_ERRORS.READER_CODE_INVALID,
    READER_ACCOUNT_CONFLICT: registrationConflict,
  })
  .input(z.object({ body: ReaderRegisterBodySchema }))
  .output(ReaderAuthResponseSchema);

const login = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/reader/auth/login',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '读者登录',
    }),
    bodyLimit({ maxBytes: 4 * 1024 }),
  )
  .errors({ INVALID_CREDENTIALS: DOMAIN_ERRORS.INVALID_CREDENTIALS })
  .input(z.object({ body: ReaderLoginBodySchema }))
  .output(ReaderAuthResponseSchema);

const me = authBase
  .meta(
    openapi({
      method: 'GET',
      path: '/reader/me',
      inputStructure: 'detailed',
      tags: ['Reader'],
      summary: '当前读者',
      spec: (current) => ({
        ...current,
        security: [{ bearerAuth: [] }],
      }),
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
      spec: (current) => ({
        ...current,
        security: [{ bearerAuth: [] }],
      }),
    }),
  )
  .output(z.void());

export const readerContract = { checkRegistration, sendCode, register, login, me, logout };

export * from './schemas.ts';
