import { oc } from '@orpc/contract';
import { openapi } from '@orpc/openapi';

import { AUTH_ERRORS, PUBLIC_ERRORS } from './errors.ts';

export const publicBase = oc.errors(PUBLIC_ERRORS);

export const authBase = publicBase.errors(AUTH_ERRORS);

export const adminBase = authBase.meta(
  openapi({
    spec: (current) => ({
      ...current,
      security: [{ bearerAuth: [] }],
    }),
  }),
);

export const userBase = authBase.meta(
  openapi({
    spec: (current) => ({
      ...current,
      security: [{ userSessionCookie: [] }],
    }),
  }),
);
