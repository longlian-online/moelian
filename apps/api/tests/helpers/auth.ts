import { SignJWT } from 'jose';

import type { AuthUser } from '../../src/infra/security/auth.decorators.ts';

export const signTestAccessToken = async (user: AuthUser, secret: string): Promise<string> =>
  new SignJWT({ username: user.username, role: user.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(secret));
