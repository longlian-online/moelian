import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import { Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import type {
  UserAuthResponse,
  UserCodeResponse,
  UserLoginBody,
  UserProfile,
  UserRegisterBody,
  UserRegistrationCheckBody,
  UserRegistrationConflicts,
} from '@moelian/contracts/user';
import { AccountStatus, isUniqueConstraintError } from '@moelian/db';
import type { DbTransactionClient } from '@moelian/db';

import {
  USER_CODE_COOLDOWN_SECONDS,
  USER_CODE_MAX_ATTEMPTS,
  USER_CODE_TTL_MS,
  USER_SESSION_REFRESH_THRESHOLD_MS,
  USER_SESSION_RETENTION_MS,
  USER_SESSION_TTL_MS,
} from './users.constants.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersRepository } from './users.repository.ts';

const TOKEN_PATTERN = /^[\w-]{43}$/;

const isValidToken = (token: string | undefined): token is string =>
  token !== undefined && TOKEN_PATTERN.test(token);

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

const digestCode = (secret: string, email: string, id: string, code: string): string =>
  createHmac('sha256', secret)
    .update(JSON.stringify(['user-register', email, id, code]))
    .digest('hex');

const codeMatches = (expected: string, received: string): boolean => {
  const expectedBytes = Buffer.from(expected, 'hex');
  const receivedBytes = Buffer.from(received, 'hex');
  return (
    expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
  );
};

@Injectable()
export class UsersService {
  constructor(
    private readonly config: AppConfigService,
    private readonly mail: MailService,
    private readonly repository: UsersRepository,
    private readonly mapper: UsersMapper,
  ) {}

  async checkRegistration(input: UserRegistrationCheckBody): Promise<UserRegistrationConflicts> {
    const users = await this.repository.findConflicts(input);
    return this.mapper.toRegistrationConflicts(users, input);
  }

  async sendCode(email: string): Promise<UserCodeResponse> {
    const conflicts = await this.checkRegistration({ email });
    if (conflicts.email) {
      throw new AppError('USER_ACCOUNT_CONFLICT', undefined, { data: conflicts });
    }

    const id = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = new Date();
    const reserved = await this.repository.reserveVerificationCode({
      email,
      id,
      codeHash: digestCode(this.config.auth.jwtSecret, email, id, code),
      now,
      expiresAt: new Date(now.getTime() + USER_CODE_TTL_MS),
      cooldownCutoff: new Date(now.getTime() - USER_CODE_COOLDOWN_SECONDS * 1000),
    });
    if (!reserved) {
      throw new AppError('TOO_MANY_REQUESTS', '请等待 60 秒后再获取验证码');
    }

    try {
      const delivery = await this.mail.send(this.mapper.toVerificationMail(email, code));
      return { delivery, resendAfterSeconds: USER_CODE_COOLDOWN_SECONDS };
    } catch (error: unknown) {
      await this.repository.releaseVerificationCode(email, id);
      throw error;
    }
  }

  async register(input: UserRegisterBody, previousToken?: string): Promise<UserAuthResponse> {
    const passwordHash = await bcrypt.hash(input.password, await bcrypt.genSalt());
    try {
      const issued = await this.repository.transaction(async (tx) => {
        // 校验失败时返回 null 而非抛错，避免事务回滚吞掉验证码错误次数累加。
        if (!(await this.consumeCodeInTx(tx, input.email, input.code))) {
          return null;
        }
        const user = await this.repository.createUserInTx(tx, {
          username: input.username,
          email: input.email,
          password_hash: passwordHash,
        });
        const token = await this.createSessionInTx(tx, user.id, previousToken);
        return this.mapper.toAuthResponse(user, token);
      });
      if (!issued) {
        throw new AppError('USER_CODE_INVALID');
      }
      return issued;
    } catch (error: unknown) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
      const data = await this.checkRegistration({
        username: input.username,
        email: input.email,
      });
      throw new AppError('USER_ACCOUNT_CONFLICT', undefined, { cause: error, data });
    }
  }

  async login(input: UserLoginBody, previousToken?: string): Promise<UserAuthResponse> {
    const user = await this.repository.findByIdentifier(input.identifier);
    if (!user || user.status !== AccountStatus.Active) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    const matched = await bcrypt.compare(input.password, user.password_hash);
    if (!matched) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    const token = await this.repository.transaction((tx) =>
      this.createSessionInTx(tx, user.id, previousToken),
    );
    return this.mapper.toAuthResponse(user, token);
  }

  async me(token: string | undefined): Promise<UserProfile> {
    if (!isValidToken(token)) {
      throw new AppError('UNAUTHORIZED');
    }
    const now = new Date();
    const session = await this.repository.findActiveSessionByTokenHash(hashToken(token), now);
    if (!session) {
      throw new AppError('UNAUTHORIZED');
    }
    if (session.expires_at.getTime() - now.getTime() <= USER_SESSION_REFRESH_THRESHOLD_MS) {
      await this.repository.extendSessionExpiry(
        session.id,
        new Date(now.getTime() + USER_SESSION_TTL_MS),
      );
    }
    return this.mapper.toProfile(session.user);
  }

  async logout(token: string | undefined): Promise<void> {
    if (!isValidToken(token)) {
      return;
    }
    await this.repository.revokeSessionByTokenHash(hashToken(token), new Date());
  }

  cleanExpiredSessions(): Promise<number> {
    return this.repository.deleteExpiredSessions(new Date(Date.now() - USER_SESSION_RETENTION_MS));
  }

  cleanExpiredCodes(): Promise<number> {
    return this.repository.deleteExpiredCodes(new Date());
  }

  private async consumeCodeInTx(
    tx: DbTransactionClient,
    email: string,
    code: string,
  ): Promise<boolean> {
    const record = await this.repository.lockVerificationCodeInTx(tx, email);
    if (!record || record.expires_at <= new Date() || record.attempts >= USER_CODE_MAX_ATTEMPTS) {
      return false;
    }

    const digest = digestCode(this.config.auth.jwtSecret, email, record.id, code);
    if (!codeMatches(record.code_hash, digest)) {
      await this.repository.incrementVerificationAttemptsInTx(tx, email);
      return false;
    }

    await this.repository.deleteVerificationCodeInTx(tx, email);
    return true;
  }

  private async createSessionInTx(
    tx: DbTransactionClient,
    userId: number,
    previousToken?: string,
  ): Promise<string> {
    if (isValidToken(previousToken)) {
      await this.repository.revokeSessionByTokenHash(hashToken(previousToken), new Date(), tx);
    }
    const token = randomBytes(32).toString('base64url');
    await this.repository.createSessionInTx(tx, {
      id: randomUUID(),
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + USER_SESSION_TTL_MS),
    });
    return token;
  }
}
