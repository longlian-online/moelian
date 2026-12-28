import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { Inject, Injectable, Optional } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { UserSessionVerifierRegistry } from '#infra/security/user-session-verifier.ts';
import type {
  UserSessionVerificationResult,
  UserSessionVerifier,
} from '#infra/security/user-session-verifier.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { AccountStatus } from '@moelian/db';
import type { DbClient, DbTransactionClient, UserSession } from '@moelian/db';

import {
  USER_SESSION_MAX_ACTIVE_PER_USER,
  USER_SESSION_MAX_LIFETIME_MS,
  USER_SESSION_RENEW_THRESHOLD_MS,
  USER_SESSION_RETENTION_MS,
  USER_SESSION_TOKEN_BYTES,
  USER_SESSION_TTL_MS,
  USER_SESSION_TTL_SECONDS,
} from './sessions.constants.ts';

export type UserSessionClientMeta = Partial<Pick<UserSession, 'user_agent' | 'ip_address'>>;

export interface CreateUserSessionInput extends UserSessionClientMeta {
  userId: number;
  previousRawToken?: string;
  now?: Date;
}

export interface IssuedUserSession {
  rawToken: string;
  sessionId: string;
  maxAgeSeconds: number;
}

@Injectable()
export class UserSessionsService implements UserSessionVerifier {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly resourceUrlService: ResourceUrlService,
    @Optional() verifierRegistry?: UserSessionVerifierRegistry,
  ) {
    verifierRegistry?.register(this);
  }

  generateRawToken(): string {
    return randomBytes(USER_SESSION_TOKEN_BYTES).toString('base64url');
  }

  hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  async createSession(input: CreateUserSessionInput): Promise<IssuedUserSession> {
    const now = input.now ?? new Date();
    const previousTokenHash =
      input.previousRawToken && input.previousRawToken.length > 0
        ? this.hashToken(input.previousRawToken)
        : undefined;

    return this.db.$transaction((tx: DbTransactionClient) =>
      this.createInTx(tx, {
        userId: input.userId,
        user_agent: input.user_agent,
        ip_address: input.ip_address,
        previousTokenHash,
        now,
      }),
    );
  }

  async createInTx(
    tx: DbTransactionClient,
    input: UserSessionClientMeta & {
      userId: number;
      previousTokenHash?: string;
      now: Date;
    },
  ): Promise<IssuedUserSession> {
    if (input.previousTokenHash) {
      await tx.userSession.updateMany({
        where: { token_hash: input.previousTokenHash, revoked_at: null },
        data: { revoked_at: input.now },
      });
    }

    const rawToken = this.generateRawToken();
    const sessionId = randomUUID();
    const expiresAt = new Date(input.now.getTime() + USER_SESSION_TTL_MS);

    await tx.userSession.create({
      data: {
        id: sessionId,
        user_id: input.userId,
        token_hash: this.hashToken(rawToken),
        expires_at: expiresAt,
        user_agent: input.user_agent ?? null,
        ip_address: input.ip_address ?? null,
      },
    });

    const overflowSessions = await tx.userSession.findMany({
      where: {
        user_id: input.userId,
        revoked_at: null,
        expires_at: { gt: input.now },
      },
      select: { id: true },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: USER_SESSION_MAX_ACTIVE_PER_USER,
    });
    if (overflowSessions.length > 0) {
      await tx.userSession.updateMany({
        where: {
          id: { in: overflowSessions.map((item) => item.id) },
          revoked_at: null,
        },
        data: { revoked_at: input.now },
      });
    }

    return {
      rawToken,
      sessionId,
      maxAgeSeconds: USER_SESSION_TTL_SECONDS,
    };
  }

  async verifySessionCookie(
    rawToken: string,
    now: Date = new Date(),
  ): Promise<UserSessionVerificationResult> {
    if (rawToken.trim().length === 0) {
      return { status: 'invalid' };
    }

    const tokenHash = this.hashToken(rawToken);
    const session = await this.db.userSession.findUnique({
      where: { token_hash: tokenHash },
      select: {
        id: true,
        expires_at: true,
        revoked_at: true,
        created_at: true,
        user: {
          select: {
            id: true,
            can_submit: true,
            nickname: true,
            email: true,
            status: true,
            deleted_at: true,
            avatar: { select: { key: true } },
          },
        },
      },
    });

    if (session?.revoked_at !== null) {
      return { status: 'invalid' };
    }

    const nowMs = now.getTime();
    const absoluteExpiresAtMs = session.created_at.getTime() + USER_SESSION_MAX_LIFETIME_MS;
    if (
      session.expires_at.getTime() <= nowMs ||
      absoluteExpiresAtMs <= nowMs ||
      session.user.deleted_at !== null ||
      session.user.status !== AccountStatus.Active
    ) {
      return { status: 'invalid' };
    }

    let renewedMaxAgeSeconds: number | undefined;
    const remainingMs = session.expires_at.getTime() - nowMs;
    if (remainingMs < USER_SESSION_RENEW_THRESHOLD_MS) {
      const nextExpiresAtMs = Math.min(nowMs + USER_SESSION_TTL_MS, absoluteExpiresAtMs);
      if (nextExpiresAtMs > session.expires_at.getTime()) {
        await this.db.userSession.updateMany({
          where: { id: session.id, revoked_at: null },
          data: { expires_at: new Date(nextExpiresAtMs) },
        });
        renewedMaxAgeSeconds = Math.max(1, Math.floor((nextExpiresAtMs - nowMs) / 1000));
      }
    }

    const avatarUrl =
      this.resourceUrlService.resolveOptionalUrl(session.user.avatar, 'avatar_sm') ?? undefined;

    return {
      status: 'valid',
      user: {
        id: session.user.id,
        ...(session.user.can_submit ? { canSubmit: true } : {}),
        nickname: session.user.nickname,
        email: session.user.email,
        ...(avatarUrl ? { avatarUrl } : {}),
        sessionId: session.id,
      },
      ...(renewedMaxAgeSeconds !== undefined ? { renewedMaxAgeSeconds } : {}),
    };
  }

  async revokeById(sessionId: string, userId: number, now: Date = new Date()): Promise<void> {
    await this.db.userSession.updateMany({
      where: {
        id: sessionId,
        user_id: userId,
        revoked_at: null,
      },
      data: { revoked_at: now },
    });
  }

  async revokeAllForUserInTx(
    client: DbClient | DbTransactionClient,
    userId: number,
    now: Date,
  ): Promise<number> {
    const result = await client.userSession.updateMany({
      where: {
        user_id: userId,
        revoked_at: null,
      },
      data: { revoked_at: now },
    });
    return result.count;
  }

  async cleanExpired(runAt: Date): Promise<number> {
    const cutoff = new Date(runAt.getTime() - USER_SESSION_RETENTION_MS);
    const result = await this.db.userSession.deleteMany({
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
}
