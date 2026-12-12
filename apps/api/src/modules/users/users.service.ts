import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';
import type {
  UserCodeBody,
  UserCodeResponse,
  UserLoginBody,
  UserProfile,
  UserRegisterBody,
  UserRegistrationCheckBody,
  UserRegistrationConflicts,
} from '@moelian/contracts/user';
import { AccountStatus, isUniqueConstraintError } from '@moelian/db';

import { isLegacyReaderHash } from './legacy-reader-hash.helper.ts';
import { hashPassword, matchesPassword } from './user-password.helper.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersRepository } from './users.repository.ts';

@Injectable()
export class UsersService {
  constructor(
    private readonly verification: VerificationService,
    private readonly repository: UsersRepository,
    private readonly mapper: UsersMapper,
  ) {}

  async checkRegistration(input: UserRegistrationCheckBody): Promise<UserRegistrationConflicts> {
    const users = await this.repository.findConflicts(input);
    return this.mapper.toRegistrationConflicts(users, input);
  }

  async sendCode(
    email: string,
    purpose: UserCodeBody['purpose'] = 'REGISTER',
  ): Promise<UserCodeResponse> {
    if (purpose === 'REGISTER') {
      const conflicts = await this.checkRegistration({ email });
      if (conflicts.email) {
        throw new AppError('USER_ACCOUNT_CONFLICT', undefined, { data: conflicts });
      }
    }
    return this.verification.sendCode(email, purpose);
  }

  codeStatus(requestId: string) {
    return this.verification.codeStatus(requestId);
  }

  async register(input: UserRegisterBody): Promise<UserProfile> {
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await this.repository.transaction(async (tx) => {
        // 校验失败时返回 null 而非抛错，避免事务回滚吞掉验证码错误次数累加。
        if (!(await this.verification.consumeCodeInTx(tx, input.email, input.code, 'REGISTER'))) {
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

  async verifyCredentials(input: UserLoginBody) {
    const user = await this.repository.findByIdentifier(input.identifier);
    if (!user || user.status !== AccountStatus.Active) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    if (!(await matchesPassword(input.password, user.password_hash))) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    let verifiedHash = user.password_hash;
    if (isLegacyReaderHash(verifiedHash)) {
      verifiedHash = await hashPassword(input.password);
      await this.repository.upgradePasswordHash(user, verifiedHash);
    }
    return { profile: this.mapper.toProfile(user), verifiedHash };
  }
}
