import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';
import { jwtVerify } from 'jose';

import { RoleSchema } from '@moelian/contracts/common';

import { AppConfigService } from '../config/app-config.module.ts';
import { IS_PUBLIC_KEY, setRequestUser } from './auth.decorators.ts';
import type { AuthUser } from './auth.decorators.ts';
import { createSecurityHttpException } from './security-error.ts';

const BEARER_HEADER_PATTERN = /^Bearer[ \t]+(\S+)$/i;
const POSITIVE_INT_STRING_PATTERN = /^[1-9]\d*$/;

const extractBearerToken = (req: NodeRequest): string | undefined => {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return undefined;
  const match = BEARER_HEADER_PATTERN.exec(header.trim());
  return match?.[1];
};

const parseAuthUserFromPayload = (
  payload: Readonly<Record<string, unknown>>,
): AuthUser | undefined => {
  const sub = payload.sub;
  const username = payload.username;
  const roleResult = RoleSchema.safeParse(payload.role);
  if (typeof sub !== 'string' || !POSITIVE_INT_STRING_PATTERN.test(sub)) return undefined;
  if (typeof username !== 'string' || username.trim().length === 0) return undefined;
  if (!roleResult.success) return undefined;
  const id = Number(sub);
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  return {
    id,
    username,
    role: roleResult.data,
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

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<NodeRequest>();
    const token = extractBearerToken(req);
    if (!token) {
      throw createSecurityHttpException('UNAUTHORIZED');
    }

    try {
      const { payload } = await jwtVerify(token, this.secretKey, {
        algorithms: ['HS256'],
      });
      const user = parseAuthUserFromPayload(payload);
      if (!user) {
        throw createSecurityHttpException('UNAUTHORIZED');
      }
      setRequestUser(req, user);
      return true;
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw createSecurityHttpException('UNAUTHORIZED');
    }
  }
}
