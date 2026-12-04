import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';

import { AppError } from '#infra/errors/app-error.ts';
import { Role } from '@moelian/contracts/common';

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

    if (!user) {
      throw new AppError('UNAUTHORIZED');
    }

    if (user.role !== Role.SuperAdmin) {
      throw new AppError('FORBIDDEN');
    }

    return true;
  }
}
