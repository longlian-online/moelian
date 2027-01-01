import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase, authBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import { rateLimit } from '../rate-limit-meta.ts';
import {
  AuthAdminSchema,
  AuthChangePasswordBodySchema,
  AuthLoginBodySchema,
  AuthTokenResponseSchema,
  AuthUpdateProfileBodySchema,
} from './schemas.ts';

const login = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/auth/login',
      inputStructure: 'detailed',
      summary: '管理员登录',
      tags: ['Auth'],
    }),
    bodyLimit({ maxBytes: 16 * 1024 }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 10, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({
    INVALID_CREDENTIALS: DOMAIN_ERRORS.INVALID_CREDENTIALS,
    ADMIN_DISABLED: DOMAIN_ERRORS.ADMIN_DISABLED,
  })
  .input(
    z.object({
      body: AuthLoginBodySchema,
    }),
  )
  .output(AuthTokenResponseSchema);

const refresh = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/auth/refresh',
      inputStructure: 'detailed',
      summary: '刷新访问令牌',
      tags: ['Auth'],
    }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 30, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .errors({
    ADMIN_DISABLED: DOMAIN_ERRORS.ADMIN_DISABLED,
  })
  .output(AuthTokenResponseSchema);

const logout = authBase
  .meta(
    openapi({
      method: 'POST',
      path: '/auth/logout',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '退出登录',
      tags: ['Auth'],
    }),
  )
  .output(z.void());

const me = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/auth/me',
      inputStructure: 'detailed',
      summary: '获取当前登录管理员资料',
      tags: ['Auth'],
    }),
  )
  .errors({
    ADMIN_DISABLED: DOMAIN_ERRORS.ADMIN_DISABLED,
  })
  .output(AuthAdminSchema);

const updateProfile = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/auth/me',
      inputStructure: 'detailed',
      summary: '更新当前登录管理员资料',
      tags: ['Auth'],
    }),
  )
  .errors({
    ADMIN_DISABLED: DOMAIN_ERRORS.ADMIN_DISABLED,
    RESOURCE_INVALID: DOMAIN_ERRORS.RESOURCE_INVALID,
  })
  .input(
    z.object({
      body: AuthUpdateProfileBodySchema,
    }),
  )
  .output(AuthAdminSchema);

const changePassword = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/auth/password',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '修改当前管理员密码',
      tags: ['Auth'],
    }),
    bodyLimit({ maxBytes: 16 * 1024 }),
  )
  .errors({
    CURRENT_PASSWORD_INVALID: DOMAIN_ERRORS.CURRENT_PASSWORD_INVALID,
    ADMIN_DISABLED: DOMAIN_ERRORS.ADMIN_DISABLED,
  })
  .input(
    z.object({
      body: AuthChangePasswordBodySchema,
    }),
  )
  .output(z.void());

export const authContract = {
  login,
  refresh,
  logout,
  me,
  updateProfile,
  changePassword,
};

export * from './schemas.ts';
