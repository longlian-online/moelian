import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

import { Role } from '@moelian/contracts/common';

import { createSecurityHttpException } from './security-error.ts';

export const IS_PUBLIC_KEY = 'moelian:isPublic';
export const REQUIRE_SUPER_ADMIN_KEY = 'moelian:requireSuperAdmin';
const REQUEST_USERS = new WeakMap<object, AuthUser>();

export interface AuthUser {
  readonly id: number;
  readonly username: string;
  readonly role: Role;
}

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const RequireSuperAdmin = () => SetMetadata(REQUIRE_SUPER_ADMIN_KEY, true);

export const setRequestUser = (request: object, user: AuthUser): void => {
  REQUEST_USERS.set(request, user);
};

export const getRequestUser = (request: object): AuthUser | undefined => REQUEST_USERS.get(request);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser | undefined => {
    const request = ctx.switchToHttp().getRequest<object>();
    return getRequestUser(request);
  },
);

export const RequiredCurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const request = ctx.switchToHttp().getRequest<object>();
    const user = getRequestUser(request);
    if (!user) {
      throw createSecurityHttpException('UNAUTHORIZED');
    }
    return user;
  },
);
