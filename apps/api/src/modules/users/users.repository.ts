import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { UserRegistrationCheckBody } from '@moelian/contracts/user';
import type { DbClient, DbTransactionClient, Prisma, User } from '@moelian/db';

const USER_PROFILE_SELECT = {
  id: true,
  username: true,
} satisfies Prisma.UserSelect;

export type UserProfileRow = Prisma.UserGetPayload<{
  select: typeof USER_PROFILE_SELECT;
}>;

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  transaction<T>(fn: (tx: DbTransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  findConflicts(
    input: UserRegistrationCheckBody,
  ): Promise<Array<Pick<User, 'username' | 'email'>>> {
    const conditions: Array<Prisma.UserWhereInput> = [];
    if (input.username !== undefined) conditions.push({ username: input.username });
    if (input.email !== undefined) conditions.push({ email: input.email });

    return this.db.user.findMany({
      where: { OR: conditions },
      select: { username: true, email: true },
    });
  }

  findByIdentifier(identifier: string): Promise<User | null> {
    return this.db.user.findFirst({
      where: { OR: [{ username: identifier }, { email: identifier }] },
    });
  }

  async upgradePasswordHash(
    user: Pick<User, 'id' | 'password_hash'>,
    passwordHash: string,
  ): Promise<void> {
    await this.db.user.updateMany({
      where: { id: user.id, password_hash: user.password_hash },
      data: { password_hash: passwordHash },
    });
  }

  createUserInTx(
    tx: DbTransactionClient,
    data: Pick<User, 'username' | 'email' | 'password_hash'>,
  ): Promise<UserProfileRow> {
    return tx.user.create({
      data,
      select: USER_PROFILE_SELECT,
    });
  }

  async lockUser(tx: DbTransactionClient, email: string) {
    const [user] = await tx.$queryRaw<Array<User>>`
      SELECT * FROM "User" WHERE "email" = ${email} AND "status" = 'Active' FOR UPDATE
    `;
    return user;
  }

  findSessionUser(id: number, sessionId: string) {
    return this.db.user.findFirst({
      where: {
        id,
        sessions: { some: { id: sessionId, revoked_at: null, expires_at: { gt: new Date() } } },
      },
    });
  }

  hasSession(tx: DbTransactionClient, userId: number, sessionId: string) {
    return tx.userSession.findFirst({
      where: { id: sessionId, user_id: userId, revoked_at: null, expires_at: { gt: new Date() } },
      select: { id: true },
    });
  }

  async replacePassword(tx: DbTransactionClient, user: User, passwordHash: string) {
    await tx.user.update({ where: { id: user.id }, data: { password_hash: passwordHash } });
  }
}
