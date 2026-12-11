import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import { UsersService } from '#modules/users/users.service.ts';
import type { UserAuthResponse, UserLoginBody, UserProfile } from '@moelian/contracts/user';

import {
  USER_SESSION_REFRESH_THRESHOLD_MS,
  USER_SESSION_RETENTION_MS,
  USER_SESSION_TTL_MS,
} from './sessions.constants.ts';
import { SessionsMapper } from './sessions.mapper.ts';
import { SessionsRepository } from './sessions.repository.ts';

const TOKEN_PATTERN = /^[\w-]{43}$/;

const isValidToken = (token: string | undefined): token is string =>
  token !== undefined && TOKEN_PATTERN.test(token);

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

@Injectable()
export class UserSessionsService {
  constructor(
    private readonly usersService: UsersService,
    private readonly repository: SessionsRepository,
    private readonly mapper: SessionsMapper,
  ) {}

  async login(input: UserLoginBody, previousToken?: string): Promise<UserAuthResponse> {
    const user = await this.usersService.verifyCredentials(input);
    const token = await this.repository.transaction(async (tx) => {
      const now = new Date();
      if (isValidToken(previousToken)) {
        await this.repository.revokeUserSessionByTokenHash(hashToken(previousToken), now, tx);
      }
      const nextToken = randomBytes(32).toString('base64url');
      await this.repository.createUserSessionInTx(tx, {
        id: randomUUID(),
        userId: user.id,
        tokenHash: hashToken(nextToken),
        expiresAt: new Date(now.getTime() + USER_SESSION_TTL_MS),
      });
      return nextToken;
    });
    return this.mapper.toUserAuthResponse(user, token);
  }

  async me(token: string | undefined): Promise<UserProfile> {
    if (!isValidToken(token)) {
      throw new AppError('UNAUTHORIZED');
    }
    const now = new Date();
    const session = await this.repository.findActiveUserSessionByTokenHash(hashToken(token), now);
    if (!session) {
      throw new AppError('UNAUTHORIZED');
    }
    if (session.expires_at.getTime() - now.getTime() <= USER_SESSION_REFRESH_THRESHOLD_MS) {
      await this.repository.extendUserSessionExpiry(
        session.id,
        new Date(now.getTime() + USER_SESSION_TTL_MS),
      );
    }
    return this.mapper.toUserProfile(session);
  }

  async logout(token: string | undefined): Promise<void> {
    if (!isValidToken(token)) {
      return;
    }
    await this.repository.revokeUserSessionByTokenHash(hashToken(token), new Date());
  }

  cleanExpired(): Promise<number> {
    return this.repository.deleteExpiredUserSessions(
      new Date(Date.now() - USER_SESSION_RETENTION_MS),
    );
  }
}
