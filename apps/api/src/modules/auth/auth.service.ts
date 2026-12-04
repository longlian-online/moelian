import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import type { RefreshSessionClientMeta } from '#modules/sessions/sessions.service.ts';
import { UsersService } from '#modules/users/users.service.ts';
import type {
  AuthLoginBody,
  AuthTokenResponse,
  AuthUser as AuthUserDto,
} from '@moelian/contracts/auth';
import type { DbClient } from '@moelian/db';
import { Status } from '@moelian/db';

import { REFRESH_TOKEN_TTL_MS } from './auth.constants.ts';
import { AuthMapper } from './auth.mapper.ts';
import { TokenService } from './token.service.ts';

export type AuthClientMeta = RefreshSessionClientMeta;

export interface AuthIssuedSession {
  readonly response: AuthTokenResponse;
  readonly refreshToken: string;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly sessionsService: SessionsService,
    private readonly usersService: UsersService,
    private readonly tokenService: TokenService,
    private readonly mapper: AuthMapper,
    private readonly logger: AppLoggerService,
  ) {}

  async login(input: AuthLoginBody, meta: AuthClientMeta): Promise<AuthIssuedSession> {
    const user = await this.usersService.findActiveByUsernameWithAvatar(input.username);
    if (!user) {
      throw new AppError('INVALID_CREDENTIALS');
    }

    const matched = await bcrypt.compare(input.password, user.password);
    if (!matched) {
      throw new AppError('INVALID_CREDENTIALS');
    }

    if (user.status === Status.Disable) {
      throw new AppError('USER_DISABLED');
    }

    const { rawToken, tokenHash } = this.tokenService.generateRefreshToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    await this.sessionsService.create({
      user_id: user.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      ...meta,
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
      throw new AppError('UNAUTHORIZED');
    }

    const tokenHash = this.tokenService.hashRefreshToken(rawRefreshToken);
    const session = await this.sessionsService.findByTokenHash(tokenHash);
    if (!session) {
      throw new AppError('UNAUTHORIZED');
    }

    const now = new Date();

    if (session.revoked_at !== null) {
      // 重放检测：已轮换过的旧令牌被再次提交，说明可能发生令牌泄露，整条 family 链立即作废。
      if (session.replaced_by_id !== null) {
        await this.sessionsService.revokeFamily(session.family_id, now);
        this.logger.warn('检测到刷新令牌重放，已吊销整条会话链', {
          event: 'auth.refresh.replay_detected',
          user_id: session.user_id,
          family_id: session.family_id,
        });
      }
      throw new AppError('UNAUTHORIZED');
    }

    if (session.expires_at <= now) {
      await this.sessionsService.revokeById(session.id, now);
      throw new AppError('UNAUTHORIZED');
    }

    const user = await this.usersService.findActiveByIdWithAvatar(session.user_id);
    if (!user) {
      await this.sessionsService.revokeFamily(session.family_id, now);
      throw new AppError('UNAUTHORIZED');
    }

    if (user.status === Status.Disable) {
      await this.sessionsService.revokeFamily(session.family_id, now);
      throw new AppError('USER_DISABLED');
    }

    const { rawToken: nextRawToken, tokenHash: nextTokenHash } =
      this.tokenService.generateRefreshToken();
    const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    const rotated = await this.sessionsService.rotate({
      currentSessionId: session.id,
      user_id: user.id,
      family_id: session.family_id,
      token_hash: nextTokenHash,
      expires_at: nextExpiresAt,
      now,
      ...meta,
    });

    if (!rotated) {
      await this.sessionsService.revokeFamily(session.family_id, now);
      this.logger.warn('检测到并发刷新令牌重放，已吊销整条会话链', {
        event: 'auth.refresh.concurrent_replay_detected',
        user_id: session.user_id,
        family_id: session.family_id,
      });
      throw new AppError('UNAUTHORIZED');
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
    const session = await this.sessionsService.findByTokenHash(tokenHash);
    if (session?.revoked_at !== null) return;
    await this.sessionsService.revokeById(session.id, new Date());
  }

  async me(userId: number): Promise<AuthUserDto> {
    const user = await this.usersService.findActiveByIdWithAvatar(userId);
    if (!user) {
      throw new AppError('UNAUTHORIZED');
    }
    if (user.status === Status.Disable) {
      throw new AppError('USER_DISABLED');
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
      const currentSession = await this.sessionsService.findByTokenHash(tokenHash);
      if (
        currentSession?.user_id === userId &&
        currentSession.revoked_at === null &&
        currentSession.expires_at > now
      ) {
        keepSessionId = currentSession.id;
      }
    }

    const passwordHash = await this.usersService.preparePasswordChange(userId, newPassword);

    await this.db.$transaction(async (tx) => {
      await this.usersService.updatePasswordInTx(userId, passwordHash, tx);
      await this.sessionsService.revokeAllForUserInTx(tx, userId, now, keepSessionId);
    });
  }
}
