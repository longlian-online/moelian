import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';

export const IS_PUBLIC_KEY = 'moelian:isPublic';
const REQUEST_ADMINS = new WeakMap<object, AuthAdmin>();

export interface AuthAdmin {
  readonly id: number;
  readonly username: string;
}

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const setRequestAdmin = (request: object, admin: AuthAdmin): void => {
  REQUEST_ADMINS.set(request, admin);
};

const getRequestAdmin = (request: object): AuthAdmin | undefined => REQUEST_ADMINS.get(request);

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
