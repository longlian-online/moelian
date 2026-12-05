import { SignJWT } from 'jose';

import type { AuthAdmin } from '#infra/security/auth.decorators.ts';

export const signTestAccessToken = async (admin: AuthAdmin, secret: string): Promise<string> =>
  new SignJWT({ username: admin.username })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(admin.id))
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(secret));
