import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';

import type { AuthUser } from './user-session-verifier.ts';

export const AUTH_MODE_KEY = 'moelian:authMode';
export type AuthMode = 'admin' | 'public' | 'user' | 'optional-user';

const REQUEST_ADMINS = new WeakMap<object, AuthAdmin>();
const REQUEST_USERS = new WeakMap<object, AuthUser>();

export interface AuthAdmin {
  id: number;
  username: string;
}

export const Public = () => SetMetadata(AUTH_MODE_KEY, 'public' satisfies AuthMode);

export const UserAuth = () => SetMetadata(AUTH_MODE_KEY, 'user' satisfies AuthMode);

export const OptionalUserAuth = () =>
  SetMetadata(AUTH_MODE_KEY, 'optional-user' satisfies AuthMode);

export const setRequestAdmin = (request: object, admin: AuthAdmin): void => {
  REQUEST_ADMINS.set(request, admin);
};

const getRequestAdmin = (request: object): AuthAdmin | undefined => REQUEST_ADMINS.get(request);

export const setRequestUser = (request: object, user: AuthUser): void => {
  REQUEST_USERS.set(request, user);
};

const getRequestUser = (request: object): AuthUser | undefined => REQUEST_USERS.get(request);

export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthAdmin | undefined => {
    const request = ctx.switchToHttp().getRequest<object>();
    return getRequestAdmin(request);
  },
);

export const RequiredCurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthAdmin => {
    const request = ctx.switchToHttp().getRequest<object>();
    const admin = getRequestAdmin(request);
    if (!admin) {
      throw new AppError('UNAUTHORIZED');
    }
    return admin;
  },
);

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
      throw new AppError('UNAUTHORIZED');
    }
    return user;
  },
);
