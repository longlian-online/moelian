import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { parsePositiveInt32 } from '@moelian/contracts/common';

import { USER_ACCESS_TTL_SECONDS } from './sessions.constants.ts';

const AUDIENCE = 'moelian-main';
const TOKEN_TYPE = 'user-access+jwt';
const SESSION_ID = z.uuid();
const REFRESH_PATTERN = /^[\w-]{64}$/;

@Injectable()
export class UserTokenService {
  private readonly key: Uint8Array;

  constructor(config: AppConfigService) {
    // 管理端直接使用 JWT_SECRET 验签，用户端必须使用独立派生密钥。
    this.key = createHmac('sha256', config.auth.jwtSecret).update(TOKEN_TYPE).digest();
  }

  sign(userId: number, sessionId: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: 'HS256', typ: TOKEN_TYPE })
      .setAudience(AUDIENCE)
      .setSubject(String(userId))
      .setJti(randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(now + USER_ACCESS_TTL_SECONDS)
      .sign(this.key);
  }

  async verify(token: string | undefined) {
    if (!token) throw new AppError('UNAUTHORIZED');
    const { payload } = await jwtVerify(token, this.key, {
      algorithms: ['HS256'],
      audience: AUDIENCE,
      typ: TOKEN_TYPE,
      requiredClaims: ['exp', 'iat', 'sub', 'sid'],
    }).catch(() => {
      throw new AppError('UNAUTHORIZED');
    });
    const userId = parsePositiveInt32(payload.sub ?? '');
    const session = SESSION_ID.safeParse(payload.sid);
    if (userId === null || !session.success) throw new AppError('UNAUTHORIZED');
    const expiresIn = (payload.exp ?? 0) - Math.floor(Date.now() / 1000);
    if (expiresIn <= 0) throw new AppError('UNAUTHORIZED');
    return { userId, sessionId: session.data, expiresIn };
  }

  generateRefresh() {
    const raw = randomBytes(48).toString('base64url');
    return { raw, hash: this.digest(raw) };
  }

  refreshHash(token: string | undefined): string | undefined {
    return token && REFRESH_PATTERN.test(token) ? this.digest(token) : undefined;
  }

  private digest(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
