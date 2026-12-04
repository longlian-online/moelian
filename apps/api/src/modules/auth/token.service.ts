import { createHash, randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { SignJWT } from 'jose';

import { AppConfigService } from '../../infra/config/app-config.service.ts';
import type { AuthUser } from '../../infra/security/auth.decorators.ts';
import { ACCESS_TOKEN_TTL_SECONDS } from './auth.constants.ts';

export interface GeneratedRefreshToken {
  readonly rawToken: string;
  readonly tokenHash: string;
}

@Injectable()
export class TokenService {
  private readonly secretKey: Uint8Array;

  constructor(config: AppConfigService) {
    this.secretKey = new TextEncoder().encode(config.auth.jwtSecret);
  }

  async signAccessToken(subject: AuthUser): Promise<string> {
    const nowSeconds = Math.floor(Date.now() / 1000);
    return new SignJWT({
      username: subject.username,
      role: subject.role,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(subject.id))
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + ACCESS_TOKEN_TTL_SECONDS)
      .sign(this.secretKey);
  }

  generateRefreshToken(): GeneratedRefreshToken {
    const rawToken = randomBytes(32).toString('base64url');
    return {
      rawToken,
      tokenHash: this.hashRefreshToken(rawToken),
    };
  }

  hashRefreshToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}
