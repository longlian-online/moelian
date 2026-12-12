import { Controller, Cookies, Req, Res } from '@nestjs/common';
import type { CookieSerializeOptions } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { Public } from '#infra/security/auth.decorators.ts';
import { USER_ACCESS_COOKIE, USER_REFRESH_COOKIE, userContract } from '@moelian/contracts/user';

import { USER_ACCESS_TTL_SECONDS, USER_REFRESH_TTL_MS } from './sessions.constants.ts';
import { UserSessionsService } from './user-sessions.service.ts';

const ACCESS_PATH = '/user';
const REFRESH_PATH = '/user/auth';

@Public()
@Controller()
export class SessionsController {
  constructor(
    private readonly sessions: UserSessionsService,
    private readonly config: AppConfigService,
    private readonly adapter: HttpAdapterHost,
  ) {}

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.login)
  login(
    @Cookies(USER_REFRESH_COOKIE) previous: string | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.login).handler(async ({ input }) => {
      const options = this.cookieOptions(req, res);
      const issued = await this.sessions.login(input.body, previous);
      this.setCookies(res, options, issued);
      return issued.response;
    });
  }

  @Throttle({ default: { limit: 30, ttl: 10 * 60_000 } })
  @Implement(userContract.refresh)
  refresh(
    @Cookies(USER_REFRESH_COOKIE) token: string | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.refresh).handler(async () => {
      const options = this.cookieOptions(req, res);
      const issued = await this.sessions.refresh(token);
      this.setCookies(res, options, issued);
      return issued.response;
    });
  }

  @Implement(userContract.session)
  session(
    @Cookies(USER_ACCESS_COOKIE) access: string | undefined,
    @Cookies(USER_REFRESH_COOKIE) refresh: string | undefined,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.session).handler(async () => {
      res.setHeader('Cache-Control', 'private, no-store');
      if (!access && !refresh) return null;
      return this.sessions.me(access);
    });
  }

  @Implement(userContract.me)
  me(
    @Cookies(USER_ACCESS_COOKIE) token: string | undefined,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.me).handler(() => {
      res.setHeader('Cache-Control', 'private, no-store');
      return this.sessions.me(token);
    });
  }

  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(userContract.resetPassword)
  resetPassword() {
    return implement(userContract.resetPassword).handler(({ input }) =>
      this.sessions.resetPassword(input.body),
    );
  }

  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(userContract.changePassword)
  changePassword(
    @Cookies(USER_ACCESS_COOKIE) token: string | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.changePassword).handler(async ({ input }) => {
      const options = this.cookieOptions(req, res);
      await this.sessions.changePassword(token, input.body);
      this.clearCookies(res, options);
    });
  }

  @Implement(userContract.logout)
  logout(
    @Cookies(USER_REFRESH_COOKIE) token: string | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.logout).handler(async () => {
      const options = this.cookieOptions(req, res);
      await this.sessions.logout(token);
      this.clearCookies(res, options);
    });
  }

  private clearCookies(res: NodeResponse, options: CookieSerializeOptions) {
    this.adapter.httpAdapter.clearCookie(res, USER_ACCESS_COOKIE, {
      ...options,
      path: ACCESS_PATH,
    });
    this.adapter.httpAdapter.clearCookie(res, USER_REFRESH_COOKIE, {
      ...options,
      path: REFRESH_PATH,
    });
  }

  private setCookies(
    res: NodeResponse,
    options: CookieSerializeOptions,
    issued: Awaited<ReturnType<UserSessionsService['login']>>,
  ) {
    this.adapter.httpAdapter.setCookie(res, USER_ACCESS_COOKIE, issued.accessToken, {
      ...options,
      path: ACCESS_PATH,
      maxAge: USER_ACCESS_TTL_SECONDS,
    });
    this.adapter.httpAdapter.setCookie(res, USER_REFRESH_COOKIE, issued.refreshToken, {
      ...options,
      path: REFRESH_PATH,
      maxAge: USER_REFRESH_TTL_MS / 1000,
    });
  }

  private cookieOptions(req: NodeRequest, res: NodeResponse): CookieSerializeOptions {
    res.setHeader('Cache-Control', 'private, no-store');
    const origin = req.headers.origin;
    if (!origin || !this.config.cors.allowedOrigins.includes(origin)) {
      throw new AppError('FORBIDDEN');
    }
    const mode = this.config.auth.refreshCookieSecure;
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: mode === 'true' || (mode === 'auto' && (req.secure || req.protocol === 'https')),
    };
  }
}
