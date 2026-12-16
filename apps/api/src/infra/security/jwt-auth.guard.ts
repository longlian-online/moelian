import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';
import { jwtVerify } from 'jose';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { parsePositiveInt32 } from '@moelian/contracts/common';

import { AUTH_MODE_KEY, setRequestAdmin } from './auth.decorators.ts';
import type { AuthAdmin, AuthMode } from './auth.decorators.ts';

const BEARER_HEADER_PATTERN = /^Bearer[ \t]+(\S+)$/i;

const extractBearerToken = (req: NodeRequest): string | undefined => {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return undefined;
  const match = BEARER_HEADER_PATTERN.exec(header.trim());
  return match?.[1];
};

const parseAuthAdminFromPayload = (payload: Record<string, unknown>): AuthAdmin | undefined => {
  const sub = payload.sub;
  const username = payload.username;
  if (typeof sub !== 'string') return undefined;
  if (typeof username !== 'string' || username.trim().length === 0) return undefined;
  const id = parsePositiveInt32(sub);
  if (id === null) return undefined;
  return {
    id,
    username,
  };
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly secretKey: Uint8Array;

  constructor(
    private readonly reflector: Reflector,
    config: AppConfigService,
  ) {
    this.secretKey = new TextEncoder().encode(config.auth.jwtSecret);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const authMode =
      this.reflector.getAllAndOverride<AuthMode | undefined>(AUTH_MODE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'admin';
    if (authMode !== 'admin') {
      return true;
    }

    const req = context.switchToHttp().getRequest<NodeRequest>();
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError('UNAUTHORIZED');
    }

    try {
      const { payload } = await jwtVerify(token, this.secretKey, {
        algorithms: ['HS256'],
      });
      const admin = parseAuthAdminFromPayload(payload);
      if (!admin) {
        throw new AppError('UNAUTHORIZED');
      }
      setRequestAdmin(req, admin);
      return true;
    } catch (error: unknown) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError('UNAUTHORIZED');
    }
  }
}
