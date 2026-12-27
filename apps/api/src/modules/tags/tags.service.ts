import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminTagAllItem,
  AdminTagCreateBody,
  AdminTagCreateOutput,
  AdminTagListOutput,
  AdminTagListQuery,
  AdminTagSyncWorksOutput,
  AdminTagUpdateBody,
  AdminTagWorkBinding,
} from '@moelian/contracts/admin';
import { MIN_COMPLETE_ENDING_TAGS } from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';
import type { DbClient, DbTransactionClient, Prisma, Tag } from '@moelian/db';
import { containsFilter, isUniqueConstraintError, ResourceType, TagKind } from '@moelian/db';

import {
  TAG_WITH_ADMIN_WORK_COUNT_INCLUDE,
  TAG_WITH_PUBLIC_WORK_COUNT_INCLUDE,
  TagsMapper,
} from './tags.mapper.ts';

@Injectable()
export class TagsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: TagsMapper,
    private readonly resourcesService: ResourcesService,
    private readonly worksService: WorksService,
  ) {}

  async listAllPublic(): Promise<Array<PublicTagItem>> {
    const items = await this.db.tag.findMany({
      where: { deleted_at: null },
      include: TAG_WITH_PUBLIC_WORK_COUNT_INCLUDE,
      orderBy: [{ id: 'desc' }],
    });
    return items.map((item) => this.mapper.toPublicItem(item));
  }

  async listForAdmin(query: AdminTagListQuery): Promise<AdminTagListOutput> {
    const where: Prisma.TagWhereInput = {
      deleted_at: null,
      kind: query.kind,
      name: containsFilter(query.q, 'insensitive'),
    };
    const skip = (query.page - 1) * query.limit;
    const [total, items] = await Promise.all([
      this.db.tag.count({ where }),
      this.db.tag.findMany({
        where,
        include: TAG_WITH_ADMIN_WORK_COUNT_INCLUDE,
        skip,
        take: query.limit,
        orderBy: [{ id: 'desc' }, { name: 'asc' }],
      }),
    ]);
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item)),
      total,
    };
  }

  async listAllAdmin(): Promise<Array<AdminTagAllItem>> {
    const items = await this.db.tag.findMany({
      where: { deleted_at: null },
      include: TAG_WITH_ADMIN_WORK_COUNT_INCLUDE,
      orderBy: [{ id: 'desc' }],
    });
    return items.map((item) => this.mapper.toAdminAllItem(item));
  }

  async create(input: AdminTagCreateBody): Promise<AdminTagCreateOutput> {
    const existing = await this.findActiveByNameInsensitive(input.name);
    if (existing) {
      throw new AppError('TAG_CONFLICT');
    }
    try {
      const coverId = input.coverId ?? null;
      const created = await this.db.$transaction(async (tx) => {
        if (coverId !== null) {
          await this.resourcesService.activateInTx(coverId, ResourceType.Cover, tx);
        }
        return tx.tag.create({
          data: {
            name: input.name,
            kind: input.kind,
            cover_id: coverId,
          },
        });
      });
      return { id: created.id };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async update(id: number, input: AdminTagUpdateBody): Promise<void> {
    try {
      const now = new Date();
      await this.db.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: number }>>`
          SELECT "id" FROM "Tag" WHERE "id" = ${id} AND "deleted_at" IS NULL FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new AppError('TAG_NOT_FOUND');
        }
        const tag = await this.findActiveById(id, tx);
        if (!tag) {
          throw new AppError('TAG_NOT_FOUND');
        }
        if (input.name.toLowerCase() !== tag.name.toLowerCase()) {
          const existing = await this.findActiveByNameInsensitive(input.name, tx);
          if (existing && existing.id !== id) {
            throw new AppError('TAG_CONFLICT');
          }
        }
        if (input.kind !== undefined && input.kind !== tag.kind) {
          const [workRefCount, endingVoteCount, genreVoteCount] = await Promise.all([
            tx.workTag.count({ where: { tag_id: id } }),
            tx.readerClassificationSubmission.count({ where: { ending_tag_id: id } }),
            tx.readerClassificationSubmissionTag.count({ where: { tag_id: id } }),
          ]);
          if (workRefCount + endingVoteCount + genreVoteCount > 0) {
            throw new AppError('TAG_KIND_LOCKED');
          }
        }
        await this.resourcesService.swapResourceInTx(
          input.coverId,
          tag.cover_id,
          ResourceType.Cover,
          tx,
          now,
        );
        await tx.tag.update({
          where: { id },
          data: {
            name: input.name,
            kind: input.kind,
            cover_id: input.coverId,
          },
        });
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  /** 事务内按 id 升序锁目标 Work 行以对齐全站写锁序，并通过 WorksService 同步公开更新时间。 */
  async syncWorks(
    tagId: number,
    bindings: Array<AdminTagWorkBinding>,
  ): Promise<AdminTagSyncWorksOutput> {
    const deduplicated = new Map<number, boolean>();
    for (const binding of bindings) {
      deduplicated.set(binding.workId, binding.bound);
    }
    const sortedWorkIds = [...deduplicated.keys()].toSorted((left, right) => left - right);
    if (sortedWorkIds.length === 0) {
      const tag = await this.findActiveById(tagId);
      if (!tag) {
        throw new AppError('TAG_NOT_FOUND');
      }
      return { added: 0, removed: 0 };
    }

    const bindWorkIds: Array<number> = [];
    const unbindWorkIds: Array<number> = [];
    for (const [workId, bound] of deduplicated) {
      if (bound) {
        bindWorkIds.push(workId);
      } else {
        unbindWorkIds.push(workId);
      }
    }

    return this.db.$transaction(async (tx) => {
      const lockedWorks = await tx.$queryRaw<Array<{ id: number }>>`
        SELECT "id"
        FROM "Work"
        WHERE "id" = ANY(${sortedWorkIds}::integer[]) AND "deleted_at" IS NULL
        ORDER BY "id" ASC
        FOR UPDATE
      `;
      const tag = await this.findActiveById(tagId, tx);
      if (!tag) {
        throw new AppError('TAG_NOT_FOUND');
      }
      if (lockedWorks.length !== sortedWorkIds.length) {
        throw new AppError('BAD_REQUEST', '存在无效或已删除的作品 ID');
      }

      const existingBindings = await tx.workTag.findMany({
        where: { tag_id: tagId, work_id: { in: sortedWorkIds } },
        select: { work_id: true },
      });
      const existingWorkIdSet = new Set(existingBindings.map((row) => row.work_id));

      if (tag.kind === TagKind.Ending && bindWorkIds.length > 0) {
        await tx.workTag.deleteMany({
          where: {
            work_id: { in: bindWorkIds },
            tag_id: { not: tagId },
            tag: { kind: TagKind.Ending },
          },
        });
      }
      const added =
        bindWorkIds.length > 0
          ? (
              await tx.workTag.createMany({
                data: bindWorkIds.map((workId) => ({ work_id: workId, tag_id: tagId })),
                skipDuplicates: true,
              })
            ).count
          : 0;
      const removed =
        unbindWorkIds.length > 0
          ? (
              await tx.workTag.deleteMany({
                where: { tag_id: tagId, work_id: { in: unbindWorkIds } },
              })
            ).count
          : 0;

      const changedWorkIds = [
        ...bindWorkIds.filter((workId) => !existingWorkIdSet.has(workId)),
        ...unbindWorkIds.filter((workId) => existingWorkIdSet.has(workId)),
      ];
      if (changedWorkIds.length > 0) {
        await this.worksService.touchPublishedWorksUpdatedAtInTx(changedWorkIds, tx);
      }
      return { added, removed };
    });
  }

  async delete(id: number): Promise<void> {
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: number }>>`
        SELECT "id" FROM "Tag" WHERE "id" = ${id} AND "deleted_at" IS NULL FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new AppError('TAG_NOT_FOUND');
      }
      const tag = await this.findActiveById(id, tx);
      if (!tag) {
        throw new AppError('TAG_NOT_FOUND');
      }
      const bindCount = await tx.workTag.count({
        where: {
          tag_id: id,
          work: { deleted_at: null },
        },
      });
      if (bindCount > 0) {
        throw new AppError('TAG_IN_USE');
      }
      await tx.tag.update({
        where: { id },
        data: { deleted_at: now, cover_id: null },
      });
      await this.resourcesService.releaseInTx([tag.cover_id], tx, now);
    });
  }

  async findActiveTagsByIds(ids: Array<number>): Promise<Array<Tag>> {
    if (ids.length === 0) return [];
    return this.db.tag.findMany({
      where: {
        id: { in: ids },
        deleted_at: null,
      },
    });
  }

  private async findActiveById(id: number, tx?: DbTransactionClient): Promise<Tag | null> {
    const client = tx ?? this.db;
    return client.tag.findFirst({
      where: { id, deleted_at: null },
    });
  }

  async listEndingTagsForSummary(extraIds: Array<number> = []): Promise<Array<Tag>> {
    const orConditions: Array<Prisma.TagWhereInput> = [{ deleted_at: null, kind: TagKind.Ending }];
    if (extraIds.length > 0) {
      orConditions.push({ id: { in: extraIds } });
    }
    return this.db.tag.findMany({
      where: { OR: orConditions },
      orderBy: [{ id: 'asc' }],
    });
  }

  async hasCompleteActiveEndingTags(): Promise<boolean> {
    const count = await this.db.tag.count({
      where: {
        deleted_at: null,
        kind: TagKind.Ending,
      },
    });
    return count >= MIN_COMPLETE_ENDING_TAGS;
  }

  private async findActiveByNameInsensitive(
    name: string,
    tx?: DbTransactionClient,
  ): Promise<Tag | null> {
    const client = tx ?? this.db;
    return client.tag.findFirst({
      where: {
        deleted_at: null,
        name: { equals: name, mode: 'insensitive' },
      },
    });
  }
}
