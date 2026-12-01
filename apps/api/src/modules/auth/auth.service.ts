import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import type {
  AuthLoginBody,
  AuthTokenResponse,
  AuthUser as AuthUserDto,
} from '@moelian/contracts/auth';
import { Status } from '@moelian/db';

import { AppConfigService } from '../../infra/config/app-config.module.ts';
import { AppLoggerService } from '../../infra/observability/logger.service.ts';
import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { UsersService } from '../users/users.service.ts';
import { AuthMapper } from './auth.mapper.ts';
import { AuthRepository } from './auth.repository.ts';
import { TokenService } from './token.service.ts';

export interface AuthClientMeta {
  readonly userAgent?: string;
  readonly ipAddress?: string;
}

export interface AuthIssuedSession {
  readonly response: AuthTokenResponse;
  readonly refreshToken: string;
}

const REFRESH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly authRepository: AuthRepository,
    private readonly tokenService: TokenService,
    private readonly mapper: AuthMapper,
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  async login(input: AuthLoginBody, meta: AuthClientMeta): Promise<AuthIssuedSession> {
    const user = await this.usersService.findActiveByUsernameWithAvatar(input.username);
    if (!user) {
      throw new AppDomainError('INVALID_CREDENTIALS');
    }

    const matched = await bcrypt.compare(input.password, user.password);
    if (!matched) {
      throw new AppDomainError('INVALID_CREDENTIALS');
    }

    if (user.status === Status.Disable) {
      throw new AppDomainError('USER_DISABLED');
    }

    const { rawToken, tokenHash } = this.tokenService.generateRefreshToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.auth.refreshTokenTtlSeconds * 1000);

    await this.authRepository.createSession({
      id: randomUUID(),
      userId: user.id,
      familyId: randomUUID(),
      tokenHash,
      expiresAt,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    const accessToken = await this.tokenService.signAccessToken({
      id: user.id,
      username: user.username,
      role: user.role,
    });

    return {
      response: {
        accessToken,
        user: this.mapper.toAuthUser(user),
      },
      refreshToken: rawToken,
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    meta: AuthClientMeta,
  ): Promise<AuthIssuedSession> {
    if (!rawRefreshToken) {
      throw new AppDomainError('UNAUTHORIZED');
    }

    const tokenHash = this.tokenService.hashRefreshToken(rawRefreshToken);
    const session = await this.authRepository.findByTokenHash(tokenHash);
    if (!session) {
      throw new AppDomainError('UNAUTHORIZED');
    }

    const now = new Date();

    if (session.revoked_at !== null) {
      // 重放检测：已轮换过的旧令牌被再次提交，说明可能发生令牌泄露，整条 family 链立即作废。
      if (session.replaced_by_id !== null) {
        await this.authRepository.revokeFamily(session.family_id, now);
        this.logger.warn('检测到刷新令牌重放，已吊销整条会话链', {
          event: 'auth.refresh.replay_detected',
          user_id: session.user_id,
          family_id: session.family_id,
        });
      }
      throw new AppDomainError('UNAUTHORIZED');
    }

    if (session.expires_at <= now) {
      await this.authRepository.revokeById(session.id, now);
      throw new AppDomainError('UNAUTHORIZED');
    }

    const user = await this.usersService.findActiveByIdWithAvatar(session.user_id);
    if (!user) {
      await this.authRepository.revokeFamily(session.family_id, now);
      throw new AppDomainError('UNAUTHORIZED');
    }

    if (user.status === Status.Disable) {
      await this.authRepository.revokeFamily(session.family_id, now);
      throw new AppDomainError('USER_DISABLED');
    }

    const { rawToken: nextRawToken, tokenHash: nextTokenHash } =
      this.tokenService.generateRefreshToken();
    const nextExpiresAt = new Date(now.getTime() + this.config.auth.refreshTokenTtlSeconds * 1000);

    const rotated = await this.authRepository.rotateSessionAtomic(
      session.id,
      {
        id: randomUUID(),
        userId: user.id,
        familyId: session.family_id,
        tokenHash: nextTokenHash,
        expiresAt: nextExpiresAt,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
      },
      now,
    );

    if (!rotated) {
      await this.authRepository.revokeFamily(session.family_id, now);
      this.logger.warn('检测到并发刷新令牌重放，已吊销整条会话链', {
        event: 'auth.refresh.concurrent_replay_detected',
        user_id: session.user_id,
        family_id: session.family_id,
      });
      throw new AppDomainError('UNAUTHORIZED');
    }

    const accessToken = await this.tokenService.signAccessToken({
      id: user.id,
      username: user.username,
      role: user.role,
    });

    return {
      response: {
        accessToken,
        user: this.mapper.toAuthUser(user),
      },
      refreshToken: nextRawToken,
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = this.tokenService.hashRefreshToken(rawRefreshToken);
    const session = await this.authRepository.findByTokenHash(tokenHash);
    if (session?.revoked_at !== null) return;
    await this.authRepository.revokeById(session.id, new Date());
  }

  async me(userId: number): Promise<AuthUserDto> {
    const user = await this.usersService.findActiveByIdWithAvatar(userId);
    if (!user) {
      throw new AppDomainError('UNAUTHORIZED');
    }
    if (user.status === Status.Disable) {
      throw new AppDomainError('USER_DISABLED');
    }
    return this.mapper.toAuthUser(user);
  }

  async changePassword(
    userId: number,
    newPassword: string,
    currentRawRefreshToken?: string,
  ): Promise<void> {
    const now = new Date();
    let keepSessionId: string | undefined;

    if (currentRawRefreshToken) {
      const tokenHash = this.tokenService.hashRefreshToken(currentRawRefreshToken);
      const currentSession = await this.authRepository.findByTokenHash(tokenHash);
      if (
        currentSession?.user_id === userId &&
        currentSession.revoked_at === null &&
        currentSession.expires_at > now
      ) {
        keepSessionId = currentSession.id;
      }
    }

    const passwordHash = await this.usersService.preparePasswordChange(userId, newPassword);

    await this.authRepository.runTransaction(async (tx) => {
      await this.usersService.updatePasswordInTx(userId, passwordHash, tx);
      await this.authRepository.revokeAllForUser(userId, now, keepSessionId, tx);
    });
  }

  async cleanExpiredRefreshSessions(): Promise<number> {
    const cutoff = new Date(Date.now() - REFRESH_RETENTION_MS);
    return this.authRepository.deleteExpiredBefore(cutoff);
  }
}
