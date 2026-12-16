import { Controller, Cookies, Req, Res } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { Public, RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import {
  assertTrustedOrigin,
  buildHttpOnlyCookieOptions,
} from '#infra/security/cookie-security.ts';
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

  private setRefreshCookie(req: NodeRequest, res: NodeResponse, rawToken: string): void {
    this.httpAdapterHost.httpAdapter.setCookie(
      res,
      REFRESH_COOKIE_NAME,
      rawToken,
      buildHttpOnlyCookieOptions(req, this.config, {
        path: REFRESH_COOKIE_PATH,
        maxAgeSeconds: REFRESH_TOKEN_TTL_SECONDS,
      }),
    );
  }

  private clearRefreshCookie(req: NodeRequest, res: NodeResponse): void {
    this.httpAdapterHost.httpAdapter.clearCookie(
      res,
      REFRESH_COOKIE_NAME,
      buildHttpOnlyCookieOptions(req, this.config, { path: REFRESH_COOKIE_PATH }),
    );
  }

  private assertAdminOrigin(req: NodeRequest): void {
    // 浏览器带 Origin 或 cross-site 写请求须命中管理端白名单，无 Origin 保留服务端与集成测试兼容。
    assertTrustedOrigin(req, this.config.cors.adminAllowedOrigins, { requireOrigin: false });
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(authContract.login)
  login(@Req() req: NodeRequest, @Res({ passthrough: true }) res: NodeResponse) {
    return implement(authContract.login).handler(async ({ input }) => {
      this.assertAdminOrigin(req);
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
      this.assertAdminOrigin(req);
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
      this.assertAdminOrigin(req);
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
