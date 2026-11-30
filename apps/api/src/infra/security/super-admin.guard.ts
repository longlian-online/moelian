import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';

import { Role } from '@moelian/contracts/common';
import { AUTH_ERRORS } from '@moelian/contracts/errors';

import { getRequestContext } from '../observability/request-context.ts';
import { getRequestUser, REQUIRE_SUPER_ADMIN_KEY } from './auth.decorators.ts';

@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }

    const requiresSuperAdmin = this.reflector.getAllAndOverride<boolean>(REQUIRE_SUPER_ADMIN_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiresSuperAdmin) {
      return true;
    }

    const req = context.switchToHttp().getRequest<NodeRequest>();
    const user = getRequestUser(req);
    const requestContext = getRequestContext();

    if (!user) {
      if (requestContext) {
        requestContext.errorCode = 'UNAUTHORIZED';
      }
      throw new UnauthorizedException({
        defined: true,
        code: 'UNAUTHORIZED',
        status: 401,
        message: AUTH_ERRORS.UNAUTHORIZED.message,
      });
    }

    if (user.role !== Role.SuperAdmin) {
      if (requestContext) {
        requestContext.errorCode = 'FORBIDDEN';
      }
      throw new ForbiddenException({
        defined: true,
        code: 'FORBIDDEN',
        status: 403,
        message: AUTH_ERRORS.FORBIDDEN.message,
      });
    }

    return true;
  }
}
