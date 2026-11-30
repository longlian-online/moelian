import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

import { Role } from '@moelian/contracts/common';

export const IS_PUBLIC_KEY = 'moelian:isPublic';
export const REQUIRE_SUPER_ADMIN_KEY = 'moelian:requireSuperAdmin';
const REQUEST_USER_SYMBOL = Symbol('moelian:authUser');

export interface AuthUser {
  readonly id: number;
  readonly username: string;
  readonly role: Role;
}

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const RequireSuperAdmin = () => SetMetadata(REQUIRE_SUPER_ADMIN_KEY, true);

export const setRequestUser = (request: object, user: AuthUser): void => {
  Reflect.set(request, REQUEST_USER_SYMBOL, user);
};

export const getRequestUser = (request: object): AuthUser | undefined => {
  const value: unknown = Reflect.get(request, REQUEST_USER_SYMBOL);
  if (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'username' in value &&
    'role' in value
  ) {
    return value as AuthUser;
  }
  return undefined;
};

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser | undefined => {
    const request = ctx.switchToHttp().getRequest<object>();
    return getRequestUser(request);
  },
);
