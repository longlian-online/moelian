import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';
import type { VerificationPurpose } from '#modules/verification/verification.service.ts';
import { AccountStatus, isUniqueConstraintError, ResourceType } from '@moelian/db';
import type { DbClient, DbTransactionClient } from '@moelian/db';

import {
  deriveDefaultNickname,
  hashUserPassword,
  normalizeEmail,
  normalizeNickname,
  verifyDummyUserPassword,
  verifyUserPassword,
} from './user-password.helper.ts';

const LOGIN_FAIL_WINDOW_SECONDS = 15 * 60;
const LOGIN_FAIL_MAX_ATTEMPTS = 10;

const USER_PROFILE_SELECT = {
  id: true,
  can_submit: true,
  nickname: true,
  email: true,
  avatar: { select: { key: true } },
} as const;

const RECORD_LOGIN_FAIL_LUA = `
local key = KEYS[1]
local windowSec = tonumber(ARGV[1])
local count = redis.call('INCR', key)
local ttl = redis.call('TTL', key)
if count == 1 or ttl < 0 then
  redis.call('EXPIRE', key, windowSec)
end
return count
`;

interface LockedUserRow {
  id: number;
  email: string;
  password_hash: string;
  status: string;
}

interface MemoryLoginFailEntry {
  count: number;
  expiresAtMs: number;
}

export interface UserProfileRecord {
  id: number;
  nickname: string;
  email: string;
  canSubmit?: boolean;
  avatarUrl?: string;
}

export interface UserRegistrationConflicts {
  emailTaken: boolean;
}

@Injectable()
export class UsersService {
  async setSubmissionAccess(tx: DbTransactionClient, id: number, enabled: boolean) {
    const result = await tx.user.updateMany({
      where: { id, deleted_at: null, status: enabled ? AccountStatus.Active : undefined },
      data: { can_submit: enabled },
    });
    if (!result.count) throw new AppError('BAD_REQUEST', '用户不可用');
  }

  private readonly keyPrefix: string;
  private readonly memoryLoginFails = new Map<string, MemoryLoginFailEntry>();

  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly userSessionsService: UserSessionsService,
    private readonly verificationService: VerificationService,
    private readonly resourceUrlService: ResourceUrlService,
    private readonly resourcesService: ResourcesService,
    config: AppConfigService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
  ) {
    this.keyPrefix = config.redis.keyPrefix;
  }

  async findActiveProfileById(userId: number): Promise<UserProfileRecord | null> {
    const row = await this.db.user.findFirst({
      where: {
        id: userId,
        deleted_at: null,
        status: AccountStatus.Active,
      },
      select: USER_PROFILE_SELECT,
    });
    return row ? this.toProfile(row) : null;
  }

  async checkActiveConflicts(input: { email: string }): Promise<UserRegistrationConflicts> {
    const normalizedEmail = normalizeEmail(input.email);
    const emailMatch = await this.db.user.findFirst({
      where: { email: normalizedEmail, deleted_at: null },
      select: { id: true },
    });

    return {
      emailTaken: emailMatch !== null,
    };
  }

  /** 发送邮件验证码 */
  async sendVerificationCode(input: {
    email: string;
    purpose: VerificationPurpose;
  }): Promise<{ resendAfterSeconds: number }> {
    const email = normalizeEmail(input.email);

    if (input.purpose === 'register') {
      const existing = await this.db.user.findFirst({
        where: { email, deleted_at: null },
        select: { id: true },
      });
      if (existing) {
        throw new AppError('USER_ACCOUNT_CONFLICT', undefined, {
          data: { email: true },
        });
      }
      return this.verificationService.sendCode({
        email,
        purpose: 'register',
        shouldDeliver: true,
      });
    }

    const activeUser = await this.db.user.findFirst({
      where: { email, deleted_at: null, status: AccountStatus.Active },
      select: { id: true },
    });
    return this.verificationService.sendCode({
      email,
      purpose: 'reset_password',
      shouldDeliver: activeUser !== null,
    });
  }

  async register(input: {
    email: string;
    password: string;
    code: string;
  }): Promise<UserProfileRecord> {
    const email = normalizeEmail(input.email);

    // 先校验验证码与活跃冲突再执行 bcrypt，防止无效验证码或冲突请求打满线程池。
    await this.verificationService.peekVerify(email, input.code, 'register');
    const conflicts = await this.checkActiveConflicts({ email });
    if (conflicts.emailTaken) {
      throw this.createConflictError(conflicts);
    }

    const passwordHash = await hashUserPassword(input.password);
    await this.verificationService.verifyAndConsume(email, input.code, 'register');

    const now = new Date();
    try {
      const created = await this.db.user.create({
        data: {
          nickname: deriveDefaultNickname(email),
          email,
          password_hash: passwordHash,
          status: AccountStatus.Active,
          email_verified_at: now,
        },
        select: USER_PROFILE_SELECT,
      });
      return this.toProfile(created);
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        const latestConflicts = await this.checkActiveConflicts({ email });
        throw this.createConflictError(latestConflicts, error);
      }
      throw error;
    }
  }

  async verifyCredentials(input: {
    account: string;
    password: string;
  }): Promise<UserProfileRecord> {
    const account = normalizeEmail(input.account);
    await this.assertLoginNotLocked(account);

    const user = await this.db.user.findFirst({
      where: { email: account, deleted_at: null },
      select: {
        id: true,
        can_submit: true,
        nickname: true,
        email: true,
        password_hash: true,
        status: true,
        avatar: { select: { key: true } },
      },
    });

    if (!user || user.status !== AccountStatus.Active) {
      await verifyDummyUserPassword(input.password);
      await this.recordLoginFailure(account);
      throw new AppError('INVALID_CREDENTIALS');
    }

    const matched = await verifyUserPassword(input.password, user.password_hash);
    if (!matched) {
      await this.recordLoginFailure(account);
      throw new AppError('INVALID_CREDENTIALS');
    }

    await this.clearLoginFailures(user.email);
    return this.toProfile(user);
  }

  async updateNickname(userId: number, nickname: string): Promise<UserProfileRecord> {
    const trimmed = normalizeNickname(nickname);
    const existing = await this.db.user.findFirst({
      where: {
        id: userId,
        deleted_at: null,
        status: AccountStatus.Active,
      },
      select: { id: true },
    });
    if (!existing) {
      throw new AppError('UNAUTHORIZED');
    }

    const updated = await this.db.user.update({
      where: { id: userId },
      data: { nickname: trimmed },
      select: USER_PROFILE_SELECT,
    });
    return this.toProfile(updated);
  }

  async resetPassword(input: { email: string; code: string; newPassword: string }): Promise<void> {
    const email = normalizeEmail(input.email);
    await this.verificationService.peekVerify(email, input.code, 'reset_password');
    const passwordHash = await hashUserPassword(input.newPassword);
    const now = new Date();

    const updatedEmail = await this.db.$transaction(async (tx: DbTransactionClient) => {
      const rows = await tx.$queryRaw<Array<LockedUserRow>>`
        SELECT "id", "email", "password_hash", "status"
        FROM "User"
        WHERE "email" = ${email} AND "deleted_at" IS NULL
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked || locked.status !== AccountStatus.Active) {
        throw new AppError('USER_CODE_INVALID');
      }

      await this.verificationService.verifyAndConsume(email, input.code, 'reset_password');
      await tx.user.update({
        where: { id: locked.id },
        data: { password_hash: passwordHash },
      });
      await this.userSessionsService.revokeAllForUserInTx(tx, locked.id, now);
      return locked.email;
    });

    await this.clearLoginFailures(updatedEmail);
  }

  async changePassword(
    userId: number,
    input: { currentPassword: string; newPassword: string },
  ): Promise<void> {
    const existing = await this.db.user.findFirst({
      where: {
        id: userId,
        deleted_at: null,
        status: AccountStatus.Active,
      },
      select: {
        id: true,
        email: true,
        password_hash: true,
      },
    });
    if (!existing) {
      throw new AppError('UNAUTHORIZED');
    }

    const matched = await verifyUserPassword(input.currentPassword, existing.password_hash);
    if (!matched) {
      throw new AppError('CURRENT_PASSWORD_INVALID');
    }

    const nextHash = await hashUserPassword(input.newPassword);
    const now = new Date();

    await this.db.$transaction(async (tx: DbTransactionClient) => {
      const rows = await tx.$queryRaw<Array<LockedUserRow>>`
        SELECT "id", "email", "password_hash", "status"
        FROM "User"
        WHERE "id" = ${userId} AND "deleted_at" IS NULL
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked || locked.status !== AccountStatus.Active) {
        throw new AppError('UNAUTHORIZED');
      }
      if (locked.password_hash !== existing.password_hash) {
        throw new AppError('CURRENT_PASSWORD_INVALID');
      }

      await tx.user.update({
        where: { id: userId },
        data: { password_hash: nextHash },
      });
      await this.userSessionsService.revokeAllForUserInTx(tx, userId, now);
    });

    await this.verificationService.invalidateReset(existing.email);
    await this.clearLoginFailures(existing.email);
  }

  async deleteAccount(userId: number, currentPassword: string): Promise<void> {
    const existing = await this.db.user.findFirst({
      where: {
        id: userId,
        deleted_at: null,
        status: AccountStatus.Active,
      },
      select: {
        id: true,
        email: true,
        password_hash: true,
      },
    });
    if (!existing) {
      throw new AppError('UNAUTHORIZED');
    }

    const matched = await verifyUserPassword(currentPassword, existing.password_hash);
    if (!matched) {
      throw new AppError('CURRENT_PASSWORD_INVALID');
    }

    const now = new Date();
    await this.db.$transaction(async (tx: DbTransactionClient) => {
      const rows = await tx.$queryRaw<Array<LockedUserRow & { avatar_id: number | null }>>`
        SELECT "id", "email", "password_hash", "status", "avatar_id"
        FROM "User"
        WHERE "id" = ${userId} AND "deleted_at" IS NULL
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked || locked.status !== AccountStatus.Active) {
        throw new AppError('UNAUTHORIZED');
      }
      if (locked.password_hash !== existing.password_hash) {
        throw new AppError('CURRENT_PASSWORD_INVALID');
      }

      if (locked.avatar_id !== null) {
        await this.resourcesService.bindUserResourceInTx(tx, {
          type: ResourceType.Avatar,
          creatorId: userId,
          resourceId: null,
          replacedResourceId: locked.avatar_id,
        });
      }
      await tx.user.update({
        where: { id: userId },
        data: { deleted_at: now, avatar_id: null },
      });
      await this.userSessionsService.revokeAllForUserInTx(tx, userId, now);
    });

    await this.verificationService.invalidateReset(existing.email);
    await this.clearLoginFailures(existing.email);
  }

  private toProfile(row: {
    id: number;
    nickname: string;
    email: string;
    can_submit: boolean;
    avatar: { key: string } | null;
  }): UserProfileRecord {
    const avatarUrl =
      this.resourceUrlService.resolveOptionalUrl(row.avatar, 'avatar_lg') ?? undefined;
    return {
      id: row.id,
      ...(row.can_submit ? { canSubmit: true } : {}),
      nickname: row.nickname,
      email: row.email,
      ...(avatarUrl ? { avatarUrl } : {}),
    };
  }

  private createConflictError(conflicts: UserRegistrationConflicts, cause?: unknown): AppError {
    return new AppError('USER_ACCOUNT_CONFLICT', undefined, {
      data: {
        email: conflicts.emailTaken,
      },
      ...(cause !== undefined ? { cause } : {}),
    });
  }

  private loginFailKey(account: string): string {
    return `${this.keyPrefix}:user:login:fail:${account}`;
  }

  private async assertLoginNotLocked(account: string): Promise<void> {
    const key = this.loginFailKey(account);
    if (this.redis) {
      const raw = await this.redis.get(key);
      const count = raw ? Number(raw) : 0;
      if (count >= LOGIN_FAIL_MAX_ATTEMPTS) {
        const ttl = await this.redis.ttl(key);
        throw new AppError('TOO_MANY_REQUESTS', undefined, {
          data: { retryAfterSeconds: Math.max(1, ttl > 0 ? ttl : LOGIN_FAIL_WINDOW_SECONDS) },
        });
      }
      return;
    }

    const nowMs = performance.now();
    const entry = this.memoryLoginFails.get(key);
    if (!entry || entry.expiresAtMs <= nowMs) {
      this.memoryLoginFails.delete(key);
      return;
    }
    if (entry.count >= LOGIN_FAIL_MAX_ATTEMPTS) {
      throw new AppError('TOO_MANY_REQUESTS', undefined, {
        data: { retryAfterSeconds: Math.max(1, Math.ceil((entry.expiresAtMs - nowMs) / 1000)) },
      });
    }
  }

  private async recordLoginFailure(account: string): Promise<void> {
    const key = this.loginFailKey(account);
    if (this.redis) {
      await this.redis.eval(RECORD_LOGIN_FAIL_LUA, 1, key, LOGIN_FAIL_WINDOW_SECONDS);
      return;
    }

    const nowMs = performance.now();
    const existing = this.memoryLoginFails.get(key);
    if (!existing || existing.expiresAtMs <= nowMs) {
      this.memoryLoginFails.set(key, {
        count: 1,
        expiresAtMs: nowMs + LOGIN_FAIL_WINDOW_SECONDS * 1000,
      });
      return;
    }
    existing.count += 1;
  }

  private async clearLoginFailures(...accounts: Array<string>): Promise<void> {
    const keys = Array.from(new Set(accounts.filter((item) => item.length > 0)), (item) =>
      this.loginFailKey(item),
    );
    if (keys.length === 0) {
      return;
    }
    if (this.redis) {
      await this.redis.del(...keys);
      return;
    }
    for (const key of keys) {
      this.memoryLoginFails.delete(key);
    }
  }
}
