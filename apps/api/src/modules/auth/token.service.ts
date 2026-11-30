import { createHash, randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { SignJWT } from 'jose';

import type { Role } from '@moelian/contracts/common';

import { AppConfigService } from '../../infra/config/app-config.module.ts';

export interface AccessTokenSubject {
  readonly id: number;
  readonly username: string;
  readonly role: Role;
}

export interface GeneratedRefreshToken {
  readonly rawToken: string;
  readonly tokenHash: string;
}

@Injectable()
export class TokenService {
  private readonly secretKey: Uint8Array;

  constructor(private readonly config: AppConfigService) {
    this.secretKey = new TextEncoder().encode(config.auth.jwtSecret);
  }

  async signAccessToken(subject: AccessTokenSubject): Promise<string> {
    const nowSeconds = Math.floor(Date.now() / 1000);
    return new SignJWT({
      username: subject.username,
      role: subject.role,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(subject.id))
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + this.config.auth.accessTokenTtlSeconds)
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
