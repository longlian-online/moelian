import { Controller, Cookies, Req, Res } from '@nestjs/common';
import type { CookieSerializeOptions } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { authContract } from '@moelian/contracts/auth';

import { AppConfigService } from '../../infra/config/app-config.module.ts';
import { REFRESH_COOKIE_NAME } from '../../infra/config/env.schema.ts';
import { Public, RequiredCurrentUser } from '../../infra/security/auth.decorators.ts';
import type { AuthUser } from '../../infra/security/auth.decorators.ts';
import { AuthService } from './auth.service.ts';

const extractClientMeta = (req: NodeRequest) => ({
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
  ipAddress: req.ip,
});

@Controller()
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: AppConfigService,
    private readonly httpAdapterHost: HttpAdapterHost,
  ) {}

  private buildRefreshCookieOptions(includeMaxAge: boolean): CookieSerializeOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      path: this.config.auth.refreshCookiePath,
      secure: this.config.isProduction,
      ...(includeMaxAge ? { maxAge: this.config.auth.refreshTokenTtlSeconds } : {}),
      ...(this.config.auth.refreshCookieDomain !== undefined
        ? { domain: this.config.auth.refreshCookieDomain }
        : {}),
    };
  }

  private setRefreshCookie(res: NodeResponse, rawToken: string): void {
    this.httpAdapterHost.httpAdapter.setCookie(
      res,
      this.config.auth.refreshCookieName,
      rawToken,
      this.buildRefreshCookieOptions(true),
    );
  }

  private clearRefreshCookie(res: NodeResponse): void {
    this.httpAdapterHost.httpAdapter.clearCookie(
      res,
      this.config.auth.refreshCookieName,
      this.buildRefreshCookieOptions(false),
    );
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(authContract.login)
  login(@Req() req: NodeRequest, @Res({ passthrough: true }) res: NodeResponse) {
    return implement(authContract.login).handler(async ({ input }) => {
      const issued = await this.authService.login(input.body, extractClientMeta(req));
      this.setRefreshCookie(res, issued.refreshToken);
      return issued.response;
    });
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 10 * 60_000 } })
  @Implement(authContract.refresh)
  refresh(
    @Cookies(REFRESH_COOKIE_NAME) refreshCookie: string | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(authContract.refresh).handler(async () => {
      try {
        const issued = await this.authService.refresh(refreshCookie, extractClientMeta(req));
        this.setRefreshCookie(res, issued.refreshToken);
        return issued.response;
      } catch (error: unknown) {
        this.clearRefreshCookie(res);
        throw error;
      }
    });
  }

  @Public()
  @Implement(authContract.logout)
  logout(
    @Cookies(REFRESH_COOKIE_NAME) refreshCookie: string | undefined,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(authContract.logout).handler(async () => {
      await this.authService.logout(refreshCookie);
      this.clearRefreshCookie(res);
    });
  }

  @Implement(authContract.me)
  me(@RequiredCurrentUser() user: AuthUser) {
    return implement(authContract.me).handler(async () => this.authService.me(user.id));
  }

  @Implement(authContract.changePassword)
  changePassword(
    @RequiredCurrentUser() user: AuthUser,
    @Cookies(REFRESH_COOKIE_NAME) refreshCookie: string | undefined,
  ) {
    return implement(authContract.changePassword).handler(async ({ input }) => {
      await this.authService.changePassword(user.id, input.body.newPassword, refreshCookie);
    });
  }
}
