import { Controller, Cookies, Req, Res } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import {
  CurrentUser,
  OptionalUserAuth,
  Public,
  RequiredCurrentUser,
  UserAuth,
} from '#infra/security/auth.decorators.ts';
import {
  assertTrustedOrigin,
  buildHttpOnlyCookieOptions,
} from '#infra/security/cookie-security.ts';
import type { AuthUser } from '#infra/security/user-session-verifier.ts';
import { USER_COOKIE_PATH, USER_SESSION_COOKIE, userContract } from '@moelian/contracts/user';
import type { UserProfile } from '@moelian/contracts/user';

import { UserAuthService } from './user-auth.service.ts';

const toUserProfile = (user: AuthUser): UserProfile => ({
  id: user.id,
  nickname: user.nickname,
  email: user.email,
  ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
});

const extractClientMeta = (req: NodeRequest) => ({
  user_agent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  ip_address: req.ip ?? null,
});

@Controller()
export class UserAuthController {
  constructor(
    private readonly userAuthService: UserAuthService,
    private readonly config: AppConfigService,
    private readonly httpAdapterHost: HttpAdapterHost,
  ) {}

  private setSessionCookie(
    req: NodeRequest,
    res: NodeResponse,
    rawToken: string,
    maxAgeSeconds: number,
  ): void {
    this.httpAdapterHost.httpAdapter.setCookie(
      res,
      USER_SESSION_COOKIE,
      rawToken,
      buildHttpOnlyCookieOptions(req, this.config, {
        path: USER_COOKIE_PATH,
        maxAgeSeconds,
      }),
    );
  }

  private clearSessionCookie(req: NodeRequest, res: NodeResponse): void {
    this.httpAdapterHost.httpAdapter.clearCookie(
      res,
      USER_SESSION_COOKIE,
      buildHttpOnlyCookieOptions(req, this.config, { path: USER_COOKIE_PATH }),
    );
  }

  private assertMainOriginIfBrowser(req: NodeRequest): void {
    // 浏览器带 Origin 或 cross-site 公开写请求须命中主站白名单，无 Origin 保留 CLI 与测试兼容。
    assertTrustedOrigin(req, this.config.cors.mainAllowedOrigins, { requireOrigin: false });
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Implement(userContract.auth.checkRegistration)
  checkRegistration(@Req() req: NodeRequest) {
    return implement(userContract.auth.checkRegistration).handler(({ input }) => {
      this.assertMainOriginIfBrowser(req);
      return this.userAuthService.checkRegistration(input.body);
    });
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(userContract.auth.sendCode)
  sendCode(@Req() req: NodeRequest) {
    return implement(userContract.auth.sendCode).handler(({ input }) => {
      this.assertMainOriginIfBrowser(req);
      return this.userAuthService.sendCode(input.body);
    });
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.auth.register)
  register(@Req() req: NodeRequest) {
    return implement(userContract.auth.register).handler(({ input }) => {
      this.assertMainOriginIfBrowser(req);
      return this.userAuthService.register(input.body);
    });
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.auth.login)
  login(
    @Cookies(USER_SESSION_COOKIE) previousCookie: string | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.auth.login).handler(async ({ input }) => {
      this.assertMainOriginIfBrowser(req);
      res.setHeader('Cache-Control', 'private, no-store');
      const outcome = await this.userAuthService.login(
        input.body,
        extractClientMeta(req),
        previousCookie,
      );
      this.setSessionCookie(req, res, outcome.rawToken, outcome.maxAgeSeconds);
      return outcome.profile;
    });
  }

  @OptionalUserAuth()
  @Implement(userContract.auth.session)
  session(@CurrentUser() user: AuthUser | undefined) {
    return implement(userContract.auth.session).handler(() => (user ? toUserProfile(user) : null));
  }

  @UserAuth()
  @Implement(userContract.auth.logout)
  logout(
    @RequiredCurrentUser() user: AuthUser,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.auth.logout).handler(async () => {
      await this.userAuthService.logout(user.sessionId, user.id);
      this.clearSessionCookie(req, res);
    });
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.auth.resetPassword)
  resetPassword(@Req() req: NodeRequest, @Res({ passthrough: true }) res: NodeResponse) {
    return implement(userContract.auth.resetPassword).handler(async ({ input }) => {
      this.assertMainOriginIfBrowser(req);
      await this.userAuthService.resetPassword(input.body);
      this.clearSessionCookie(req, res);
    });
  }

  @UserAuth()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.auth.changePassword)
  changePassword(
    @RequiredCurrentUser() user: AuthUser,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.auth.changePassword).handler(async ({ input }) => {
      await this.userAuthService.changePassword(user.id, input.body);
      this.clearSessionCookie(req, res);
    });
  }

  @UserAuth()
  @Implement(userContract.me)
  me(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.me).handler(() => toUserProfile(user));
  }

  @UserAuth()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Implement(userContract.updateProfile)
  updateProfile(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.updateProfile).handler(({ input }) =>
      this.userAuthService.updateProfile(user.id, input.body),
    );
  }

  @UserAuth()
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(userContract.deleteAccount)
  deleteAccount(
    @RequiredCurrentUser() user: AuthUser,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(userContract.deleteAccount).handler(async ({ input }) => {
      await this.userAuthService.deleteAccount(user.id, input.body);
      this.clearSessionCookie(req, res);
    });
  }

  @UserAuth()
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Implement(userContract.createAvatarUpload)
  createAvatarUpload(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.createAvatarUpload).handler(({ input }) =>
      this.userAuthService.createAvatarUpload(user.id, input.body.size),
    );
  }

  @UserAuth()
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Implement(userContract.updateAvatar)
  updateAvatar(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.updateAvatar).handler(({ input }) =>
      this.userAuthService.updateAvatar(user.id, user.sessionId, input.body.resourceId),
    );
  }

  @UserAuth()
  @Implement(userContract.removeAvatar)
  removeAvatar(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.removeAvatar).handler(() =>
      this.userAuthService.removeAvatar(user.id, user.sessionId),
    );
  }
}
