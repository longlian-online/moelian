import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type {
  ReaderAuthResponse,
  ReaderCodeResponse,
  ReaderLoginBody,
  ReaderProfile,
  ReaderRegisterBody,
  ReaderRegistrationCheckBody,
  ReaderRegistrationConflicts,
} from '@moelian/contracts/reader';
import { AccountStatus, isUniqueConstraintError } from '@moelian/db';
import type { DbClient, Prisma } from '@moelian/db';

import { ReaderCodesService } from './reader-codes.service.ts';
import { ReaderSessionsService } from './reader-sessions.service.ts';
import { USER_PROFILE_SELECT } from './readers.constants.ts';

@Injectable()
export class ReadersService {
  private dummyPasswordHash: Promise<string> | null = null;

  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly codes: ReaderCodesService,
    private readonly sessions: ReaderSessionsService,
  ) {}

  async checkRegistration(
    input: ReaderRegistrationCheckBody,
  ): Promise<ReaderRegistrationConflicts> {
    const conditions: Array<Prisma.UserWhereInput> = [];
    if (input.username !== undefined) conditions.push({ username: input.username });
    if (input.email !== undefined) conditions.push({ email: input.email });

    const users = await this.db.user.findMany({
      where: { OR: conditions },
      select: { username: true, email: true },
    });
    return {
      username: users.some((user) => user.username === input.username),
      email: users.some((user) => user.email === input.email),
    };
  }

  async sendCode(email: string): Promise<ReaderCodeResponse> {
    const conflicts = await this.checkRegistration({ email });
    if (conflicts.email) {
      throw new AppError('READER_ACCOUNT_CONFLICT', undefined, { data: conflicts });
    }
    return this.codes.send(email);
  }

  async register(input: ReaderRegisterBody, previousToken?: string): Promise<ReaderAuthResponse> {
    const passwordHash = await bcrypt.hash(input.password, await bcrypt.genSalt());
    try {
      const issued = await this.db.$transaction(async (tx) => {
        // 校验失败时返回 null 而非抛错，避免事务回滚吞掉验证码错误次数累加。
        if (!(await this.codes.consumeInTx(tx, input.email, input.code))) {
          return null;
        }
        const reader = await tx.user.create({
          data: {
            username: input.username,
            email: input.email,
            password_hash: passwordHash,
          },
          select: USER_PROFILE_SELECT,
        });
        const token = await this.sessions.createInTx(tx, reader.id, previousToken);
        return { token, reader };
      });
      if (!issued) {
        throw new AppError('READER_CODE_INVALID');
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
      throw new AppError('READER_ACCOUNT_CONFLICT', undefined, { cause: error, data });
    }
  }

  async login(input: ReaderLoginBody, previousToken?: string): Promise<ReaderAuthResponse> {
    const user = await this.db.user.findFirst({
      where: { OR: [{ username: input.identifier }, { email: input.identifier }] },
    });
    const matched = await bcrypt.compare(
      input.password,
      user?.password_hash ?? (await this.getDummyPasswordHash()),
    );
    if (!user || !matched || user.status !== AccountStatus.Active) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    const token = await this.db.$transaction((tx) =>
      this.sessions.createInTx(tx, user.id, previousToken),
    );
    return { token, reader: { id: user.id, username: user.username } };
  }

  me(token: string | undefined): Promise<ReaderProfile> {
    return this.sessions.findActiveUser(token);
  }

  logout(token: string | undefined): Promise<void> {
    return this.sessions.revokeByToken(token);
  }

  private getDummyPasswordHash(): Promise<string> {
    this.dummyPasswordHash ??= bcrypt.hash(randomBytes(32).toString('base64url'), 10);
    return this.dummyPasswordHash;
  }
}
