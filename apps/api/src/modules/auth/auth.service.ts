import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AdminsService } from '#modules/admins/admins.service.ts';
import type { AdminWithAvatar } from '#modules/admins/admins.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import type { RefreshSessionClientMeta } from '#modules/sessions/sessions.service.ts';
import type {
  AuthAdmin as AuthAdminDto,
  AuthChangePasswordBody,
  AuthLoginBody,
  AuthTokenResponse,
  AuthUpdateProfileBody,
} from '@moelian/contracts/auth';
import type { DbClient, DbTransactionClient } from '@moelian/db';
import { AccountStatus } from '@moelian/db';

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
    private readonly adminsService: AdminsService,
    private readonly tokenService: TokenService,
    private readonly mapper: AuthMapper,
    private readonly logger: AppLoggerService,
  ) {}

  async login(input: AuthLoginBody, meta: AuthClientMeta): Promise<AuthIssuedSession> {
    const admin = await this.adminsService.findByUsernameWithAvatar(input.username);
    if (!admin) {
      throw new AppError('INVALID_CREDENTIALS');
    }

    const matched = await bcrypt.compare(input.password, admin.password);
    if (!matched) {
      throw new AppError('INVALID_CREDENTIALS');
    }

    if (admin.status === AccountStatus.Disabled) {
      throw new AppError('ADMIN_DISABLED');
    }

    const { rawToken, tokenHash } = this.tokenService.generateRefreshToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    await this.sessionsService.create({
      admin_id: admin.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      ...meta,
    });

    const accessToken = await this.tokenService.signAccessToken({
      id: admin.id,
      username: admin.username,
    });

    return {
      response: {
        accessToken,
        admin: this.mapper.toAuthAdmin(admin),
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
          admin_id: session.admin_id,
          family_id: session.family_id,
        });
      }
      throw new AppError('UNAUTHORIZED');
    }

    if (session.expires_at <= now) {
      await this.sessionsService.revokeById(session.id, now);
      throw new AppError('UNAUTHORIZED');
    }

    const admin = await this.adminsService.findByIdWithAvatar(session.admin_id);
    if (!admin) {
      await this.sessionsService.revokeFamily(session.family_id, now);
      throw new AppError('UNAUTHORIZED');
    }

    if (admin.status === AccountStatus.Disabled) {
      await this.sessionsService.revokeFamily(session.family_id, now);
      throw new AppError('ADMIN_DISABLED');
    }

    const { rawToken: nextRawToken, tokenHash: nextTokenHash } =
      this.tokenService.generateRefreshToken();
    const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    const rotated = await this.sessionsService.rotate({
      currentSessionId: session.id,
      admin_id: admin.id,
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
        admin_id: session.admin_id,
        family_id: session.family_id,
      });
      throw new AppError('UNAUTHORIZED');
    }

    const accessToken = await this.tokenService.signAccessToken({
      id: admin.id,
      username: admin.username,
    });

    return {
      response: {
        accessToken,
        admin: this.mapper.toAuthAdmin(admin),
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

  async me(adminId: number): Promise<AuthAdminDto> {
    const admin = await this.requireEnabledAdmin(adminId);
    return this.mapper.toAuthAdmin(admin);
  }

  async updateProfile(adminId: number, input: AuthUpdateProfileBody): Promise<AuthAdminDto> {
    const now = new Date();
    const updated = await this.db.$transaction(async (tx) => {
      const admin = await this.requireEnabledAdmin(adminId, tx);
      return this.adminsService.updateProfileInTx(admin.id, admin.avatar_id, input, tx, now);
    });
    return this.mapper.toAuthAdmin(updated);
  }

  async changePassword(
    adminId: number,
    input: AuthChangePasswordBody,
    currentRawRefreshToken?: string,
  ): Promise<void> {
    const admin = await this.requireEnabledAdmin(adminId);

    const matched = await bcrypt.compare(input.currentPassword, admin.password);
    if (!matched) {
      throw new AppError('CURRENT_PASSWORD_INVALID');
    }

    const now = new Date();
    let keepSessionId: string | undefined;

    if (currentRawRefreshToken) {
      const tokenHash = this.tokenService.hashRefreshToken(currentRawRefreshToken);
      const currentSession = await this.sessionsService.findByTokenHash(tokenHash);
      if (
        currentSession?.admin_id === adminId &&
        currentSession.revoked_at === null &&
        currentSession.expires_at > now
      ) {
        keepSessionId = currentSession.id;
      }
    }

    const passwordHash = await bcrypt.hash(input.newPassword, await bcrypt.genSalt());

    await this.db.$transaction(async (tx) => {
      await this.adminsService.updatePasswordInTx(adminId, passwordHash, tx);
      await this.sessionsService.revokeAllForAdminInTx(tx, adminId, now, keepSessionId);
    });
  }

  private async requireEnabledAdmin(
    adminId: number,
    tx?: DbTransactionClient,
  ): Promise<AdminWithAvatar> {
    const admin = await this.adminsService.findByIdWithAvatar(adminId, tx);
    if (!admin) {
      throw new AppError('UNAUTHORIZED');
    }
    if (admin.status === AccountStatus.Disabled) {
      throw new AppError('ADMIN_DISABLED');
    }
    return admin;
  }
}
