import { randomInt } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import type {
  AdminUserCreateBody,
  AdminUserCreateOutput,
  AdminUserListOutput,
  AdminUserListQuery,
} from '@moelian/contracts/admin';
import type { DbTransactionClient, Status } from '@moelian/db';
import { Status as DbStatus, isUniqueConstraintError } from '@moelian/db';

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { UsersMapper } from './users.mapper.ts';
import type { UserWithAvatar } from './users.repository.ts';
import { UsersRepository } from './users.repository.ts';

export type { UserWithAvatar };

const PROTECTED_ADMIN_USERNAME = 'admin';

const generateRandomLetters = (length = 6): string => {
  let result = '';
  for (let i = 0; i < length; i += 1) {
    result += String.fromCharCode(97 + randomInt(26));
  }
  return result;
};

const generatePasswordPair = async (): Promise<{
  readonly rawPassword: string;
  readonly passwordHash: string;
}> => {
  const rawPassword = generateRandomLetters();
  const passwordHash = await bcrypt.hash(rawPassword, await bcrypt.genSalt());
  return { rawPassword, passwordHash };
};

@Injectable()
export class UsersService {
  constructor(
    private readonly repository: UsersRepository,
    private readonly mapper: UsersMapper,
  ) {}

  async listForAdmin(query: AdminUserListQuery): Promise<AdminUserListOutput> {
    const { items, total } = await this.repository.listForAdmin({
      id: query.id,
      username: query.username,
      nickname: query.nickname,
      role: query.role,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item)),
      total,
    };
  }

  async createForAdmin(input: AdminUserCreateBody): Promise<AdminUserCreateOutput> {
    const existing = await this.repository.findByUsernameIncludingDeleted(input.username);
    if (existing) {
      throw new AppDomainError('USERNAME_CONFLICT');
    }

    const { rawPassword, passwordHash } = await generatePasswordPair();
    try {
      const user = await this.repository.create({
        username: input.username,
        nickname: input.username,
        password: passwordHash,
        role: input.role,
        status: DbStatus.Enable,
      });
      return {
        id: user.id,
        username: user.username,
        nickname: user.nickname,
        password: rawPassword,
      };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppDomainError('USERNAME_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    await this.assertMutableUser(id);
    await this.repository.updateStatusAndSyncSessions(id, status, new Date());
  }

  async resetPassword(id: number): Promise<string> {
    await this.assertMutableUser(id);
    const { rawPassword, passwordHash } = await generatePasswordPair();
    await this.repository.resetPasswordAndRevokeSessions(id, passwordHash, new Date());
    return rawPassword;
  }

  async deleteUser(id: number): Promise<void> {
    await this.assertMutableUser(id);
    await this.repository.softDeleteAndRevokeSessions(id, new Date());
  }

  async findActiveByIdWithAvatar(id: number): Promise<UserWithAvatar | null> {
    return this.repository.findActiveByIdWithAvatar(id);
  }

  async findActiveByUsernameWithAvatar(username: string): Promise<UserWithAvatar | null> {
    return this.repository.findActiveByUsernameWithAvatar(username);
  }

  /** 在事务外完成账号可变性校验与 CPU 密集的 bcrypt 哈希，避免事务长时间占用连接池。 */
  async preparePasswordChange(id: number, newPassword: string): Promise<string> {
    await this.assertMutableUser(id);
    return bcrypt.hash(newPassword, await bcrypt.genSalt());
  }

  async updatePasswordInTx(
    id: number,
    passwordHash: string,
    tx: DbTransactionClient,
  ): Promise<void> {
    await this.repository.updatePassword(id, passwordHash, tx);
  }

  private async assertMutableUser(id: number): Promise<UserWithAvatar> {
    const user = await this.repository.findActiveByIdWithAvatar(id);
    if (!user) {
      throw new AppDomainError('NOT_FOUND');
    }
    if (user.username === PROTECTED_ADMIN_USERNAME) {
      throw new AppDomainError('FORBIDDEN', '禁止操作内置管理员账号');
    }
    return user;
  }
}
