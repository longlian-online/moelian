import { Inject, Injectable } from '@nestjs/common';

import type {
  DbClient,
  DbTransactionClient,
  Prisma,
  Resource,
  Role,
  Status,
  User,
} from '@moelian/db';
import { Status as DbStatus } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export type UserWithAvatar = User & {
  Avatar: Resource | null;
};

export interface ListUsersForAdminParams {
  readonly id?: number;
  readonly username?: string;
  readonly nickname?: string;
  readonly role?: Role;
  readonly status?: Status;
  readonly page: number;
  readonly limit: number;
}

export interface CreateUserRecordInput {
  readonly username: string;
  readonly nickname: string;
  readonly password: string;
  readonly role: Role;
  readonly status: Status;
}

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async findActiveByIdWithAvatar(id: number): Promise<UserWithAvatar | null> {
    return this.db.user.findFirst({
      where: { id, deleted_at: null },
      include: { Avatar: true },
    });
  }

  async findActiveByUsernameWithAvatar(username: string): Promise<UserWithAvatar | null> {
    return this.db.user.findFirst({
      where: { username, deleted_at: null },
      include: { Avatar: true },
    });
  }

  async findByUsernameIncludingDeleted(username: string): Promise<User | null> {
    return this.db.user.findUnique({
      where: { username },
    });
  }

  async listForAdmin(
    params: ListUsersForAdminParams,
  ): Promise<{ readonly items: Array<UserWithAvatar>; readonly total: number }> {
    const where: Prisma.UserWhereInput = {
      deleted_at: null,
      ...(params.id !== undefined ? { id: params.id } : {}),
      ...(params.role !== undefined ? { role: params.role } : {}),
      ...(params.status !== undefined ? { status: params.status } : {}),
      ...(params.username !== undefined ? { username: { contains: params.username } } : {}),
      ...(params.nickname !== undefined ? { nickname: { contains: params.nickname } } : {}),
    };

    const skip = (params.page - 1) * params.limit;
    const [total, items] = await Promise.all([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        include: { Avatar: true },
        skip,
        take: params.limit,
        orderBy: { id: 'desc' },
      }),
    ]);

    return { items, total };
  }

  async create(data: CreateUserRecordInput): Promise<User> {
    return this.db.user.create({
      data: {
        username: data.username,
        nickname: data.nickname,
        password: data.password,
        avatar_id: null,
        role: data.role,
        status: data.status,
      },
    });
  }

  async updateStatusAndSyncSessions(id: number, status: Status, now: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { status },
      });
      if (status === DbStatus.Disable) {
        await tx.refreshSession.updateMany({
          where: { user_id: id, revoked_at: null },
          data: { revoked_at: now },
        });
      }
    });
  }

  async resetPasswordAndRevokeSessions(id: number, passwordHash: string, now: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { password: passwordHash },
      });
      await tx.refreshSession.updateMany({
        where: { user_id: id, revoked_at: null },
        data: { revoked_at: now },
      });
    });
  }

  async softDeleteAndRevokeSessions(id: number, now: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { deleted_at: now },
      });
      await tx.refreshSession.updateMany({
        where: { user_id: id, revoked_at: null },
        data: { revoked_at: now },
      });
    });
  }

  async updatePassword(id: number, passwordHash: string, tx?: DbTransactionClient): Promise<void> {
    const client = tx ?? this.db;
    await client.user.update({
      where: { id },
      data: { password: passwordHash },
    });
  }
}
