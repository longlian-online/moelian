import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import type { PasswordUpdate } from '#modules/users/user-passwords.service.ts';
import { UserPasswordsService } from '#modules/users/user-passwords.service.ts';
import { UsersService } from '#modules/users/users.service.ts';
import type {
  UserAuthResponse,
  UserChangePasswordBody,
  UserLoginBody,
  UserProfile,
  UserResetPasswordBody,
} from '@moelian/contracts/user';

import { USER_REFRESH_TTL_MS, USER_SESSION_RETENTION_MS } from './sessions.constants.ts';
import { SessionsMapper } from './sessions.mapper.ts';
import { SessionsRepository } from './sessions.repository.ts';
import { UserTokenService } from './user-token.service.ts';

@Injectable()
export class UserSessionsService {
  constructor(
    private readonly passwords: UserPasswordsService,
    private readonly usersService: UsersService,
    private readonly repository: SessionsRepository,
    private readonly mapper: SessionsMapper,
    private readonly tokens: UserTokenService,
  ) {}

  async login(input: UserLoginBody, previousToken?: string) {
    const { profile: user, verifiedHash } = await this.usersService.verifyCredentials(input);
    const sessionId = randomUUID();
    const next = this.tokens.generateRefresh();
    await this.repository.createUserSession(
      {
        id: sessionId,
        user_id: user.id,
        token_hash: next.hash,
        expires_at: new Date(Date.now() + USER_REFRESH_TTL_MS),
      },
      verifiedHash,
      this.tokens.refreshHash(previousToken),
    );
    return this.issue(user, sessionId, next.raw);
  }

  async refresh(token: string | undefined) {
    const hash = this.tokens.refreshHash(token);
    if (!hash) throw new AppError('UNAUTHORIZED');
    const next = this.tokens.generateRefresh();
    const now = new Date();
    const session = await this.repository.rotateUserSession(
      hash,
      next.hash,
      now,
      new Date(now.getTime() + USER_REFRESH_TTL_MS),
    );
    if (!session) throw new AppError('UNAUTHORIZED');
    return this.issue(session, session.sessionId, next.raw);
  }

  async me(token: string | undefined): Promise<UserAuthResponse> {
    const { userId, sessionId, expiresIn } = await this.tokens.verify(token);
    const user = await this.repository.findActiveProfile(sessionId, userId, new Date());
    if (!user) throw new AppError('UNAUTHORIZED');
    return this.mapper.toUserAuthResponse(user, expiresIn);
  }

  async resetPassword(input: UserResetPasswordBody) {
    const update = await this.passwords.prepareReset(input);
    await this.commitPassword(update);
  }

  async changePassword(token: string | undefined, input: UserChangePasswordBody) {
    const { userId, sessionId } = await this.tokens.verify(token);
    const update = await this.passwords.prepareChange(userId, sessionId, input);
    await this.commitPassword(update);
  }

  private async commitPassword(update: PasswordUpdate) {
    const changed = await this.repository.transaction(async (tx) => {
      const userId = await this.passwords.applyInTx(tx, update);
      // 校验失败也要提交错误次数，事务外再返回错误。
      if (userId === null) return false;
      await this.repository.revokeAllInTx(tx, userId);
      return true;
    });
    if (!changed) throw new AppError('USER_CODE_INVALID');
  }

  async logout(token: string | undefined): Promise<void> {
    const hash = this.tokens.refreshHash(token);
    if (hash) await this.repository.revokeUserSessionByTokenHash(hash, new Date());
  }

  cleanExpired(): Promise<number> {
    return this.repository.deleteExpiredUserSessions(
      new Date(Date.now() - USER_SESSION_RETENTION_MS),
    );
  }

  private async issue(user: UserProfile, sessionId: string, refreshToken: string) {
    const accessToken = await this.tokens.sign(user.id, sessionId);
    return { response: this.mapper.toUserAuthResponse(user), accessToken, refreshToken };
  }
}
