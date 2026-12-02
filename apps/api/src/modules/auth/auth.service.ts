import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import type {
  AuthLoginBody,
  AuthTokenResponse,
  AuthUser as AuthUserDto,
} from '@moelian/contracts/auth';
import { DAY_MS } from '@moelian/contracts/common';
import type { DbClient, DbTransactionClient } from '@moelian/db';
import { Status } from '@moelian/db';

import { AppConfigService } from '../../infra/config/app-config.module.ts';
import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { RefreshSessionRevoker } from '../../infra/db/refresh-session-revoker.ts';
import { AppError } from '../../infra/errors/app-error.ts';
import { AppLoggerService } from '../../infra/observability/logger.service.ts';
import { UsersService } from '../users/users.service.ts';
import { AuthMapper } from './auth.mapper.ts';
import { TokenService } from './token.service.ts';

export interface AuthClientMeta {
  readonly userAgent?: string;
  readonly ipAddress?: string;
}

export interface AuthIssuedSession {
  readonly response: AuthTokenResponse;
  readonly refreshToken: string;
}

const REFRESH_RETENTION_MS = 7 * DAY_MS;

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly sessionRevoker: RefreshSessionRevoker,
    private readonly usersService: UsersService,
    private readonly tokenService: TokenService,
    private readonly mapper: AuthMapper,
    private readonly config: AppConfigService,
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
    const expiresAt = new Date(now.getTime() + this.config.auth.refreshTokenTtlSeconds * 1000);

    await this.db.refreshSession.create({
      data: {
        id: randomUUID(),
        user_id: user.id,
        family_id: randomUUID(),
        token_hash: tokenHash,
        expires_at: expiresAt,
        user_agent: meta.userAgent ?? null,
        ip_address: meta.ipAddress ?? null,
      },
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
    const session = await this.db.refreshSession.findUnique({
      where: { token_hash: tokenHash },
    });
    if (!session) {
      throw new AppError('UNAUTHORIZED');
    }

    const now = new Date();

    if (session.revoked_at !== null) {
      // 重放检测：已轮换过的旧令牌被再次提交，说明可能发生令牌泄露，整条 family 链立即作废。
      if (session.replaced_by_id !== null) {
        await this.revokeFamily(session.family_id, now);
        this.logger.warn('检测到刷新令牌重放，已吊销整条会话链', {
          event: 'auth.refresh.replay_detected',
          user_id: session.user_id,
          family_id: session.family_id,
        });
      }
      throw new AppError('UNAUTHORIZED');
    }

    if (session.expires_at <= now) {
      await this.revokeById(session.id, now);
      throw new AppError('UNAUTHORIZED');
    }

    const user = await this.usersService.findActiveByIdWithAvatar(session.user_id);
    if (!user) {
      await this.revokeFamily(session.family_id, now);
      throw new AppError('UNAUTHORIZED');
    }

    if (user.status === Status.Disable) {
      await this.revokeFamily(session.family_id, now);
      throw new AppError('USER_DISABLED');
    }

    const { rawToken: nextRawToken, tokenHash: nextTokenHash } =
      this.tokenService.generateRefreshToken();
    const nextExpiresAt = new Date(now.getTime() + this.config.auth.refreshTokenTtlSeconds * 1000);
    const nextSessionId = randomUUID();

    // 仅当旧会话未吊销时原子标记已轮换并写入新会话；未命中说明存在并发重放竞争。
    const rotated = await this.db.$transaction(async (tx: DbTransactionClient) => {
      const updated = await tx.refreshSession.updateMany({
        where: { id: session.id, revoked_at: null },
        data: { revoked_at: now, replaced_by_id: nextSessionId },
      });
      if (updated.count === 0) {
        return false;
      }
      await tx.refreshSession.create({
        data: {
          id: nextSessionId,
          user_id: user.id,
          family_id: session.family_id,
          token_hash: nextTokenHash,
          expires_at: nextExpiresAt,
          user_agent: meta.userAgent ?? null,
          ip_address: meta.ipAddress ?? null,
        },
      });
      return true;
    });

    if (!rotated) {
      await this.revokeFamily(session.family_id, now);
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
    const session = await this.db.refreshSession.findUnique({
      where: { token_hash: tokenHash },
    });
    if (session?.revoked_at !== null) return;
    await this.revokeById(session.id, new Date());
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
      const currentSession = await this.db.refreshSession.findUnique({
        where: { token_hash: tokenHash },
      });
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
      await this.sessionRevoker.revokeAllForUser(tx, userId, now, keepSessionId);
    });
  }

  async cleanExpiredRefreshSessions(): Promise<number> {
    const cutoff = new Date(Date.now() - REFRESH_RETENTION_MS);
    const result = await this.db.refreshSession.deleteMany({
      where: {
        OR: [
          { expires_at: { lt: cutoff } },
          {
            revoked_at: {
              not: null,
              lt: cutoff,
            },
          },
        ],
      },
    });
    return result.count;
  }

  private async revokeById(id: string, now: Date): Promise<void> {
    await this.db.refreshSession.updateMany({
      where: { id, revoked_at: null },
      data: { revoked_at: now },
    });
  }

  private async revokeFamily(familyId: string, now: Date): Promise<void> {
    await this.db.refreshSession.updateMany({
      where: { family_id: familyId, revoked_at: null },
      data: { revoked_at: now },
    });
  }
}
