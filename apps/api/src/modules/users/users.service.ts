import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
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
import type { DbClient, DbTransactionClient, Prisma, UserEmailVerification } from '@moelian/db';

import {
  USER_CODE_COOLDOWN_SECONDS,
  USER_CODE_MAX_ATTEMPTS,
  USER_CODE_TTL_MS,
  USER_PROFILE_SELECT,
  USER_SESSION_REFRESH_THRESHOLD_MS,
  USER_SESSION_RETENTION_MS,
  USER_SESSION_TTL_MS,
} from './users.constants.ts';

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
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly config: AppConfigService,
    private readonly mail: MailService,
  ) {}

  async checkRegistration(input: UserRegistrationCheckBody): Promise<UserRegistrationConflicts> {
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

  async sendCode(email: string): Promise<UserCodeResponse> {
    const conflicts = await this.checkRegistration({ email });
    if (conflicts.email) {
      throw new AppError('USER_ACCOUNT_CONFLICT', undefined, { data: conflicts });
    }

    const id = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const digest = digestCode(this.config.auth.jwtSecret, email, id, code);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + USER_CODE_TTL_MS);
    const cutoff = new Date(now.getTime() - USER_CODE_COOLDOWN_SECONDS * 1000);

    const reserved = await this.db.$queryRaw<Array<Pick<UserEmailVerification, 'id'>>>`
      INSERT INTO "UserEmailVerification" ("email", "id", "code_hash", "attempts", "sent_at", "expires_at")
      VALUES (${email}, ${id}::uuid, ${digest}, 0, ${now}, ${expiresAt})
      ON CONFLICT ("email") DO UPDATE
      SET "id" = EXCLUDED."id", "code_hash" = EXCLUDED."code_hash", "attempts" = 0,
          "sent_at" = EXCLUDED."sent_at", "expires_at" = EXCLUDED."expires_at"
      WHERE "UserEmailVerification"."sent_at" <= ${cutoff}
      RETURNING "id"
    `;
    if (reserved.length === 0) {
      throw new AppError('TOO_MANY_REQUESTS', '请等待 60 秒后再获取验证码');
    }

    try {
      const delivery = await this.mail.send({
        to: email,
        subject: 'moelian 注册验证码',
        text: `你的 moelian 注册验证码是 ${code}，10 分钟内有效。请勿将验证码告诉他人。如果不是你发起的注册，请忽略此邮件。`,
      });
      return { delivery, resendAfterSeconds: USER_CODE_COOLDOWN_SECONDS };
    } catch (error: unknown) {
      await this.db.userEmailVerification.deleteMany({ where: { email, id } });
      throw error;
    }
  }

  async register(input: UserRegisterBody, previousToken?: string): Promise<UserAuthResponse> {
    const passwordHash = await bcrypt.hash(input.password, await bcrypt.genSalt());
    try {
      const issued = await this.db.$transaction(async (tx) => {
        // 校验失败时返回 null 而非抛错，避免事务回滚吞掉验证码错误次数累加。
        if (!(await this.consumeCodeInTx(tx, input.email, input.code))) {
          return null;
        }
        const user = await tx.user.create({
          data: {
            username: input.username,
            email: input.email,
            password_hash: passwordHash,
          },
          select: USER_PROFILE_SELECT,
        });
        const token = await this.createSessionInTx(tx, user.id, previousToken);
        return { token, user };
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
    const user = await this.db.user.findFirst({
      where: { OR: [{ username: input.identifier }, { email: input.identifier }] },
    });
    if (!user || user.status !== AccountStatus.Active) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    const matched = await bcrypt.compare(input.password, user.password_hash);
    if (!matched) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    const token = await this.db.$transaction((tx) =>
      this.createSessionInTx(tx, user.id, previousToken),
    );
    return { token, user: { id: user.id, username: user.username } };
  }

  async me(token: string | undefined): Promise<UserProfile> {
    if (!isValidToken(token)) {
      throw new AppError('UNAUTHORIZED');
    }
    const now = new Date();
    const session = await this.db.userSession.findFirst({
      where: {
        token_hash: hashToken(token),
        revoked_at: null,
        expires_at: { gt: now },
        user: { status: AccountStatus.Active },
      },
      select: {
        id: true,
        expires_at: true,
        user: { select: USER_PROFILE_SELECT },
      },
    });
    if (!session) {
      throw new AppError('UNAUTHORIZED');
    }
    if (session.expires_at.getTime() - now.getTime() <= USER_SESSION_REFRESH_THRESHOLD_MS) {
      await this.db.userSession.updateMany({
        where: { id: session.id, revoked_at: null },
        data: { expires_at: new Date(now.getTime() + USER_SESSION_TTL_MS) },
      });
    }
    return session.user;
  }

  async logout(token: string | undefined): Promise<void> {
    await this.revokeSession(this.db, token);
  }

  async cleanExpiredSessions(): Promise<number> {
    const cutoff = new Date(Date.now() - USER_SESSION_RETENTION_MS);
    const result = await this.db.userSession.deleteMany({
      where: {
        OR: [
          { expires_at: { lt: cutoff } },
          {
            revoked_at: {
              not: null,
              lt: cutoff,
            },
          },
        ],
      },
    });
    return result.count;
  }

  async cleanExpiredCodes(): Promise<number> {
    const result = await this.db.userEmailVerification.deleteMany({
      where: { expires_at: { lt: new Date() } },
    });
    return result.count;
  }

  private async consumeCodeInTx(
    tx: DbTransactionClient,
    email: string,
    code: string,
  ): Promise<boolean> {
    const [record] = await tx.$queryRaw<Array<UserEmailVerification>>`
      SELECT * FROM "UserEmailVerification" WHERE "email" = ${email} FOR UPDATE
    `;
    if (!record || record.expires_at <= new Date() || record.attempts >= USER_CODE_MAX_ATTEMPTS) {
      return false;
    }

    const digest = digestCode(this.config.auth.jwtSecret, email, record.id, code);
    if (!codeMatches(record.code_hash, digest)) {
      await tx.userEmailVerification.update({
        where: { email },
        data: { attempts: { increment: 1 } },
      });
      return false;
    }

    await tx.userEmailVerification.delete({ where: { email } });
    return true;
  }

  private async createSessionInTx(
    tx: DbTransactionClient,
    userId: number,
    previousToken?: string,
  ): Promise<string> {
    await this.revokeSession(tx, previousToken);
    const token = randomBytes(32).toString('base64url');
    await tx.userSession.create({
      data: {
        id: randomUUID(),
        user_id: userId,
        token_hash: hashToken(token),
        expires_at: new Date(Date.now() + USER_SESSION_TTL_MS),
      },
    });
    return token;
  }

  private async revokeSession(
    client: DbClient | DbTransactionClient,
    token: string | undefined,
  ): Promise<void> {
    if (!isValidToken(token)) {
      return;
    }
    await client.userSession.updateMany({
      where: { token_hash: hashToken(token), revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }
}
