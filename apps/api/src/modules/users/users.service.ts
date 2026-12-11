import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import type {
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
} from './users.constants.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersRepository } from './users.repository.ts';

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

  async register(input: UserRegisterBody): Promise<UserProfile> {
    const passwordHash = await bcrypt.hash(input.password, await bcrypt.genSalt());
    try {
      const user = await this.repository.transaction(async (tx) => {
        // 校验失败时返回 null 而非抛错，避免事务回滚吞掉验证码错误次数累加。
        if (!(await this.consumeCodeInTx(tx, input.email, input.code))) {
          return null;
        }
        return this.repository.createUserInTx(tx, {
          username: input.username,
          email: input.email,
          password_hash: passwordHash,
        });
      });
      if (!user) {
        throw new AppError('USER_CODE_INVALID');
      }
      return this.mapper.toProfile(user);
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

  async verifyCredentials(input: UserLoginBody): Promise<UserProfile> {
    const user = await this.repository.findByIdentifier(input.identifier);
    if (!user || user.status !== AccountStatus.Active) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    const matched = await bcrypt.compare(input.password, user.password_hash);
    if (!matched) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    return this.mapper.toProfile(user);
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
}
