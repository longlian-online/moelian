import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { HttpAdapterHost, Reflector } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { USER_COOKIE_PATH, USER_SESSION_COOKIE } from '@moelian/contracts/user';

import { AUTH_MODE_KEY, setRequestUser } from './auth.decorators.ts';
import type { AuthMode } from './auth.decorators.ts';
import {
  assertTrustedOrigin,
  buildHttpOnlyCookieOptions,
  extractCookieValue,
  MUTATING_HTTP_METHODS,
} from './cookie-security.ts';
import { UserSessionVerifierRegistry } from './user-session-verifier.ts';

@Injectable()
export class UserAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: AppConfigService,
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly verifier: UserSessionVerifierRegistry,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const authMode =
      this.reflector.getAllAndOverride<AuthMode | undefined>(AUTH_MODE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'admin';
    if (authMode !== 'user' && authMode !== 'optional-user') {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<NodeRequest>();
    const res = http.getResponse<NodeResponse>();

    res.setHeader('Cache-Control', 'private, no-store');

    const method = (req.method ?? 'GET').toUpperCase();
    if (MUTATING_HTTP_METHODS.has(method)) {
      assertTrustedOrigin(req, this.config.cors.mainAllowedOrigins, { requireOrigin: true });
    }

    const rawToken = extractCookieValue(req, USER_SESSION_COOKIE);
    if (!rawToken) {
      if (authMode === 'user') {
        throw new AppError('UNAUTHORIZED');
      }
      return true;
    }

    const verification = await this.verifier.verifySessionCookie(rawToken);
    if (verification.status === 'invalid') {
      this.httpAdapterHost.httpAdapter.clearCookie(
        res,
        USER_SESSION_COOKIE,
        buildHttpOnlyCookieOptions(req, this.config, { path: USER_COOKIE_PATH }),
      );
      if (authMode === 'user') {
        throw new AppError('UNAUTHORIZED');
      }
      return true;
    }

    if (verification.renewedMaxAgeSeconds !== undefined) {
      this.httpAdapterHost.httpAdapter.setCookie(
        res,
        USER_SESSION_COOKIE,
        rawToken,
        buildHttpOnlyCookieOptions(req, this.config, {
          path: USER_COOKIE_PATH,
          maxAgeSeconds: verification.renewedMaxAgeSeconds,
        }),
      );
    }

    setRequestUser(req, verification.user);
    return true;
  }
}
