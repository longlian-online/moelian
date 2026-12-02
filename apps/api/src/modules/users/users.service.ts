import { randomInt } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import type {
  AdminUserCreateBody,
  AdminUserCreateOutput,
  AdminUserListOutput,
  AdminUserListQuery,
} from '@moelian/contracts/admin';
import type { DbClient, DbTransactionClient, Prisma } from '@moelian/db';
import { isUniqueConstraintError, Status } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { RefreshSessionRevoker } from '../../infra/db/refresh-session-revoker.ts';
import { AppError } from '../../infra/errors/app-error.ts';
import { USER_WITH_AVATAR_INCLUDE, UsersMapper } from './users.mapper.ts';
import type { UserWithAvatar } from './users.mapper.ts';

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
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly sessionRevoker: RefreshSessionRevoker,
    private readonly mapper: UsersMapper,
  ) {}

  async listForAdmin(query: AdminUserListQuery): Promise<AdminUserListOutput> {
    const where: Prisma.UserWhereInput = {
      deleted_at: null,
      ...(query.id !== undefined ? { id: query.id } : {}),
      ...(query.role !== undefined ? { role: query.role } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.username !== undefined ? { username: { contains: query.username } } : {}),
      ...(query.nickname !== undefined ? { nickname: { contains: query.nickname } } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [total, items] = await Promise.all([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        include: USER_WITH_AVATAR_INCLUDE,
        skip,
        take: query.limit,
        orderBy: { id: 'desc' },
      }),
    ]);

    return {
      items: items.map((item) => this.mapper.toAdminListItem(item)),
      total,
    };
  }

  async createForAdmin(input: AdminUserCreateBody): Promise<AdminUserCreateOutput> {
    const existing = await this.db.user.findUnique({
      where: { username: input.username },
    });
    if (existing) {
      throw new AppError('USERNAME_CONFLICT');
    }

    const { rawPassword, passwordHash } = await generatePasswordPair();
    try {
      const user = await this.db.user.create({
        data: {
          username: input.username,
          nickname: input.username,
          password: passwordHash,
          avatar_id: null,
          role: input.role,
          status: Status.Enable,
        },
      });
      return {
        id: user.id,
        username: user.username,
        nickname: user.nickname,
        password: rawPassword,
      };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('USERNAME_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    await this.assertMutableUser(id);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { status },
      });
      if (status === Status.Disable) {
        await this.sessionRevoker.revokeAllForUser(tx, id, now);
      }
    });
  }

  async resetPassword(id: number): Promise<string> {
    await this.assertMutableUser(id);
    const { rawPassword, passwordHash } = await generatePasswordPair();
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { password: passwordHash },
      });
      await this.sessionRevoker.revokeAllForUser(tx, id, now);
    });
    return rawPassword;
  }

  async deleteUser(id: number): Promise<void> {
    await this.assertMutableUser(id);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { deleted_at: now },
      });
      await this.sessionRevoker.revokeAllForUser(tx, id, now);
    });
  }

  async findActiveByIdWithAvatar(id: number): Promise<UserWithAvatar | null> {
    return this.db.user.findFirst({
      where: { id, deleted_at: null },
      include: USER_WITH_AVATAR_INCLUDE,
    });
  }

  async findActiveByUsernameWithAvatar(username: string): Promise<UserWithAvatar | null> {
    return this.db.user.findFirst({
      where: { username, deleted_at: null },
      include: USER_WITH_AVATAR_INCLUDE,
    });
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
    await tx.user.update({
      where: { id },
      data: { password: passwordHash },
    });
  }

  private async assertMutableUser(id: number): Promise<UserWithAvatar> {
    const user = await this.findActiveByIdWithAvatar(id);
    if (!user) {
      throw new AppError('NOT_FOUND');
    }
    if (user.username === PROTECTED_ADMIN_USERNAME) {
      throw new AppError('FORBIDDEN', '禁止操作内置管理员账号');
    }
    return user;
  }
}
