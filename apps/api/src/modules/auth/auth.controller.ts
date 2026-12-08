import { Controller, Cookies, Req, Res } from '@nestjs/common';
import type { CookieSerializeOptions } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { Public, RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { authContract } from '@moelian/contracts/auth';

import {
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  REFRESH_TOKEN_TTL_SECONDS,
} from './auth.constants.ts';
import { AuthService } from './auth.service.ts';
import type { AuthClientMeta } from './auth.service.ts';

const extractClientMeta = (req: NodeRequest): AuthClientMeta => ({
  user_agent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  ip_address: req.ip ?? null,
});

@Controller()
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: AppConfigService,
    private readonly httpAdapterHost: HttpAdapterHost,
  ) {}

  private resolveRefreshCookieSecure(req: NodeRequest): boolean {
    const mode = this.config.auth.refreshCookieSecure;
    if (mode === 'true') {
      return true;
    }
    if (mode === 'false') {
      return false;
    }
    return req.secure || req.protocol === 'https';
  }

  private buildRefreshCookieOptions(
    req: NodeRequest,
    includeMaxAge: boolean,
  ): CookieSerializeOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      secure: this.resolveRefreshCookieSecure(req),
      ...(includeMaxAge ? { maxAge: REFRESH_TOKEN_TTL_SECONDS } : {}),
      ...(this.config.auth.refreshCookieDomain !== undefined
        ? { domain: this.config.auth.refreshCookieDomain }
        : {}),
    };
  }

  private setRefreshCookie(req: NodeRequest, res: NodeResponse, rawToken: string): void {
    this.httpAdapterHost.httpAdapter.setCookie(
      res,
      REFRESH_COOKIE_NAME,
      rawToken,
      this.buildRefreshCookieOptions(req, true),
    );
  }

  private clearRefreshCookie(req: NodeRequest, res: NodeResponse): void {
    this.httpAdapterHost.httpAdapter.clearCookie(
      res,
      REFRESH_COOKIE_NAME,
      this.buildRefreshCookieOptions(req, false),
    );
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(authContract.login)
  login(@Req() req: NodeRequest, @Res({ passthrough: true }) res: NodeResponse) {
    return implement(authContract.login).handler(async ({ input }) => {
      const issued = await this.authService.login(input.body, extractClientMeta(req));
      this.setRefreshCookie(req, res, issued.refreshToken);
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
        this.setRefreshCookie(req, res, issued.refreshToken);
        return issued.response;
      } catch (error: unknown) {
        this.clearRefreshCookie(req, res);
        throw error;
      }
    });
  }

  @Public()
  @Implement(authContract.logout)
  logout(
    @Cookies(REFRESH_COOKIE_NAME) refreshCookie: string | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(authContract.logout).handler(async () => {
      await this.authService.logout(refreshCookie);
      this.clearRefreshCookie(req, res);
    });
  }

  @Implement(authContract.me)
  me(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(authContract.me).handler(async () => this.authService.me(admin.id));
  }

  @Implement(authContract.updateProfile)
  updateProfile(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(authContract.updateProfile).handler(({ input }) =>
      this.authService.updateProfile(admin.id, input.body),
    );
  }

  @Implement(authContract.changePassword)
  changePassword(
    @RequiredCurrentAdmin() admin: AuthAdmin,
    @Cookies(REFRESH_COOKIE_NAME) refreshCookie: string | undefined,
  ) {
    return implement(authContract.changePassword).handler(async ({ input }) => {
      await this.authService.changePassword(admin.id, input.body, refreshCookie);
    });
  }
}
