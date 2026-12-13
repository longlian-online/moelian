import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';
import type { UserChangePasswordBody, UserResetPasswordBody } from '@moelian/contracts/user';
import type { DbTransactionClient } from '@moelian/db';
import { AccountStatus } from '@moelian/db';

import { hashPassword, matchesPassword } from './user-password.helper.ts';
import { UsersRepository } from './users.repository.ts';

export type PasswordUpdate = { email: string; digest: string } & (
  | { kind: 'reset'; code: string }
  | { kind: 'change'; userId: number; sessionId: string; originalHash: string }
);

@Injectable()
export class UserPasswordsService {
  constructor(
    private readonly repository: UsersRepository,
    private readonly verification: VerificationService,
  ) {}

  async prepareReset({ email, code, newPassword }: UserResetPasswordBody): Promise<PasswordUpdate> {
    return { kind: 'reset', email, code, digest: await hashPassword(newPassword) };
  }

  async prepareChange(
    userId: number,
    sessionId: string,
    { currentPassword, newPassword }: UserChangePasswordBody,
  ): Promise<PasswordUpdate> {
    const original = await this.repository.findSessionUser(userId, sessionId);
    if (original?.status !== AccountStatus.Active) throw new AppError('UNAUTHORIZED');
    if (!(await matchesPassword(currentPassword, original.password_hash)))
      throw new AppError('CURRENT_PASSWORD_INVALID');
    return {
      kind: 'change',
      email: original.email,
      userId,
      sessionId,
      originalHash: original.password_hash,
      digest: await hashPassword(newPassword),
    };
  }

  async applyInTx(tx: DbTransactionClient, update: PasswordUpdate) {
    const user = await this.repository.lockUser(tx, update.email);
    if (update.kind === 'reset') {
      if (
        !user ||
        !(await this.verification.consumeCodeInTx(tx, update.email, update.code, 'RESET_PASSWORD'))
      )
        return null;
    } else {
      if (
        !user ||
        user.id !== update.userId ||
        user.password_hash !== update.originalHash ||
        !(await this.repository.hasSession(tx, user.id, update.sessionId))
      ) {
        throw new AppError('UNAUTHORIZED');
      }
      await this.verification.invalidateResetInTx(tx, user.email);
    }
    await this.repository.replacePassword(tx, user, update.digest);
    return user.id;
  }
}
