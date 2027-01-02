import { randomInt } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import type {
  AdminCreateBody,
  AdminCreateOutput,
  AdminListOutput,
  AdminListQuery,
} from '@moelian/contracts/admin';
import { AccountStatus, ResourceType } from '@moelian/contracts/common';
import type { DbClient, DbTransactionClient } from '@moelian/db';
import {
  isUniqueConstraintError,
  notDeleted,
  optionalFilters,
  or,
  toContainsIlikePattern,
} from '@moelian/db';

import type { AdminWithAvatar } from './admins.mapper.ts';
import { AdminsMapper } from './admins.mapper.ts';

export type { AdminWithAvatar };

export interface AdminCuratorSummary {
  readonly id: number;
  readonly nickname: string;
  readonly avatarUrl: string | null;
  readonly status: AccountStatus;
}

const buildCharRange = (startCode: number, count: number, excluded: string): string =>
  Array.from({ length: count }, (_, index) => String.fromCharCode(startCode + index))
    .filter((char) => !excluded.includes(char))
    .join('');

const UPPER_CHARS = buildCharRange(65, 26, 'IO');
const LOWER_CHARS = buildCharRange(97, 26, 'l');
const DIGIT_CHARS = buildCharRange(48, 10, '01');
const ALL_PASSWORD_CHARS = `${UPPER_CHARS}${LOWER_CHARS}${DIGIT_CHARS}`;
const GENERATED_PASSWORD_LENGTH = 12;

const pickChar = (alphabet: string): string => alphabet[randomInt(alphabet.length)] ?? 'A';

const generateCompliantPassword = (): string => {
  const chars: Array<string> = [
    pickChar(UPPER_CHARS),
    pickChar(LOWER_CHARS),
    pickChar(DIGIT_CHARS),
  ];
  while (chars.length < GENERATED_PASSWORD_LENGTH) {
    chars.push(pickChar(ALL_PASSWORD_CHARS));
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    const current = chars[i];
    const swap = chars[j];
    if (current !== undefined && swap !== undefined) {
      chars[i] = swap;
      chars[j] = current;
    }
  }
  return chars.join('');
};

const generatePasswordPair = async (): Promise<{
  rawPassword: string;
  passwordHash: string;
}> => {
  const rawPassword = generateCompliantPassword();
  const passwordHash = await bcrypt.hash(rawPassword, await bcrypt.genSalt());
  return { rawPassword, passwordHash };
};

const lockActiveAdminIdsInTx = async (tx: DbTransactionClient): Promise<Array<{ id: number }>> =>
  tx.orm.public.Admin.where({ status: AccountStatus.Active })
    .with(notDeleted)
    .orderBy((admin) => admin.id.asc())
    .select('id')
    .forNoKeyUpdate()
    .all();

@Injectable()
export class AdminsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly sessionsService: SessionsService,
    private readonly resourcesService: ResourcesService,
    private readonly mapper: AdminsMapper,
  ) {}

  async listForAdmin(query: AdminListQuery): Promise<AdminListOutput> {
    const keywordPattern =
      query.q !== undefined && query.q.length > 0 ? toContainsIlikePattern(query.q) : undefined;
    const filtered = this.db.orm.public.Admin.with(notDeleted)
      .with(optionalFilters({ status: query.status }))
      .with((q) =>
        keywordPattern !== undefined
          ? q.where((a) => or(a.username.ilike(keywordPattern), a.nickname.ilike(keywordPattern)))
          : undefined,
      );

    const skip = (query.page - 1) * query.limit;
    const [{ count: total }, items] = await Promise.all([
      filtered.aggregate((a) => ({ count: a.count() })),
      filtered
        .include('avatar')
        .orderBy((a) => a.id.desc())
        .offset(skip)
        .limit(query.limit)
        .all(),
    ]);

    return {
      items: items.map((item) => this.mapper.toAdminListItem(item)),
      total,
    };
  }

  async createForAdmin(input: AdminCreateBody): Promise<AdminCreateOutput> {
    const existing = await this.db.orm.public.Admin.where({ username: input.username })
      .with(notDeleted)
      .select('id')
      .first();
    if (existing) {
      throw new AppError('USERNAME_CONFLICT');
    }

    const { rawPassword, passwordHash } = await generatePasswordPair();
    try {
      const admin = await this.db.orm.public.Admin.create({
        username: input.username,
        nickname: input.nickname ?? input.username,
        password: passwordHash,
        avatar_id: null,
        status: AccountStatus.Active,
      });
      return {
        id: admin.id,
        username: admin.username,
        nickname: admin.nickname,
        password: rawPassword,
      };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('USERNAME_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async updateNickname(id: number, nickname: string): Promise<void> {
    const updated = await this.db.orm.public.Admin.where({ id })
      .with(notDeleted)
      .select('id')
      .updateFirst({ nickname });
    if (!updated) {
      throw new AppError('NOT_FOUND');
    }
  }

  async updateProfileInTx(
    id: number,
    previousAvatarId: number | null,
    input: { nickname?: string; avatarId?: number | null },
    tx: DbTransactionClient,
    now: Date,
  ): Promise<AdminWithAvatar> {
    await this.resourcesService.swapResourceInTx(
      input.avatarId,
      previousAvatarId,
      ResourceType.Avatar,
      tx,
      now,
    );

    const updated = await tx.orm.public.Admin.where({ id }).include('avatar').updateFirst({
      nickname: input.nickname,
      avatar_id: input.avatarId,
    });
    if (!updated) {
      throw new AppError('NOT_FOUND');
    }
    return updated;
  }

  async updateStatus(id: number, status: AccountStatus, actorAdminId: number): Promise<void> {
    if (id === actorAdminId) {
      throw new AppError('ADMIN_SELF_ACTION_FORBIDDEN');
    }
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const activeRows =
        status === AccountStatus.Disabled ? await lockActiveAdminIdsInTx(tx) : undefined;
      const target = await tx.orm.public.Admin.where({ id })
        .with(notDeleted)
        .select('id', 'status')
        .first();
      if (!target) {
        throw new AppError('NOT_FOUND');
      }
      if (
        status === AccountStatus.Disabled &&
        target.status === AccountStatus.Active &&
        (activeRows?.length ?? 0) <= 1
      ) {
        throw new AppError('LAST_ACTIVE_ADMIN_REQUIRED');
      }
      await tx.orm.public.Admin.where({ id }).updateFirst({ status });
      if (status === AccountStatus.Disabled) {
        await this.sessionsService.revokeAllForAdminInTx(tx, id, now);
      }
    });
  }

  async resetPassword(id: number, actorAdminId: number): Promise<string> {
    if (id === actorAdminId) {
      throw new AppError('ADMIN_SELF_ACTION_FORBIDDEN');
    }
    const existing = await this.db.orm.public.Admin.where({ id })
      .with(notDeleted)
      .select('id')
      .first();
    if (!existing) {
      throw new AppError('NOT_FOUND');
    }
    const { rawPassword, passwordHash } = await generatePasswordPair();
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx.orm.public.Admin.where({ id }).updateFirst({ password: passwordHash });
      await this.sessionsService.revokeAllForAdminInTx(tx, id, now);
    });
    return rawPassword;
  }

  async deleteAdmin(id: number, actorAdminId: number): Promise<void> {
    if (id === actorAdminId) {
      throw new AppError('ADMIN_SELF_ACTION_FORBIDDEN');
    }
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const activeRows = await lockActiveAdminIdsInTx(tx);
      const target = await tx.orm.public.Admin.where({ id })
        .with(notDeleted)
        .select('id', 'status', 'avatar_id')
        .first();
      if (!target) {
        throw new AppError('NOT_FOUND');
      }
      if (target.status === AccountStatus.Active && activeRows.length <= 1) {
        throw new AppError('LAST_ACTIVE_ADMIN_REQUIRED');
      }
      await tx.orm.public.Admin.where({ id }).updateFirst({
        deleted_at: now,
        status: AccountStatus.Disabled,
        avatar_id: null,
      });
      await this.resourcesService.releaseInTx([target.avatar_id], tx, now);
      await this.sessionsService.revokeAllForAdminInTx(tx, id, now);
    });
  }

  async findByIdWithAvatar(id: number, tx?: DbTransactionClient): Promise<AdminWithAvatar | null> {
    const client = tx ?? this.db;
    return client.orm.public.Admin.where({ id }).with(notDeleted).include('avatar').first();
  }

  async findByUsernameWithAvatar(username: string): Promise<AdminWithAvatar | null> {
    return this.db.orm.public.Admin.where({ username }).with(notDeleted).include('avatar').first();
  }

  async findCuratorsByIds(ids: ReadonlyArray<number>): Promise<Map<number, AdminCuratorSummary>> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) return new Map();

    const rows = await this.db.orm.public.Admin.with(notDeleted)
      .where((a) => a.id.in(uniqueIds))
      .include('avatar')
      .all();
    const result = new Map<number, AdminCuratorSummary>();
    for (const row of rows) {
      const mapped = this.mapper.toAdminListItem(row);
      result.set(row.id, {
        id: row.id,
        nickname: mapped.nickname,
        avatarUrl: mapped.avatarUrl,
        status: row.status,
      });
    }
    return result;
  }

  async updatePasswordInTx(
    id: number,
    passwordHash: string,
    tx: DbTransactionClient,
  ): Promise<void> {
    await tx.orm.public.Admin.where({ id }).updateFirst({ password: passwordHash });
  }
}
