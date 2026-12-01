import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';

import { Role } from '@moelian/contracts/common';

import { getRequestUser, REQUIRE_SUPER_ADMIN_KEY } from './auth.decorators.ts';
import { createSecurityHttpException } from './security-error.ts';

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

    if (!user) {
      throw createSecurityHttpException('UNAUTHORIZED');
    }

    if (user.role !== Role.SuperAdmin) {
      throw createSecurityHttpException('FORBIDDEN');
    }

    return true;
  }
}
