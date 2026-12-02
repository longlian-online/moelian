import { Inject, Injectable } from '@nestjs/common';

import type {
  AdminTagAllItem,
  AdminTagCreateOutput,
  AdminTagListOutput,
  AdminTagListQuery,
  AdminTagSaveBody,
  AdminTagSyncWorksOutput,
  AdminTagWorkBinding,
} from '@moelian/contracts/admin';
import { ENDING_TAG_NAMES, splitClassificationTags } from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';
import type { DbClient, Prisma, Tag } from '@moelian/db';
import { isUniqueConstraintError } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { AppError } from '../../infra/errors/app-error.ts';
import { ResourcesService } from '../resources/resources.service.ts';
import {
  TAG_WITH_COVER_INCLUDE,
  TAG_WITH_ENABLED_WORK_COUNT_INCLUDE,
  TagsMapper,
} from './tags.mapper.ts';

@Injectable()
export class TagsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: TagsMapper,
    private readonly resourcesService: ResourcesService,
  ) {}

  async listAllPublic(): Promise<Array<PublicTagItem>> {
    const items = await this.db.tag.findMany({
      where: { deleted_at: null },
      include: TAG_WITH_ENABLED_WORK_COUNT_INCLUDE,
      orderBy: [{ id: 'desc' }],
    });
    return items.map((item) => this.mapper.toPublicItem(item));
  }

  async listForAdmin(query: AdminTagListQuery): Promise<AdminTagListOutput> {
    const where: Prisma.TagWhereInput = {
      deleted_at: null,
      ...(query.id !== undefined ? { id: query.id } : {}),
      ...(query.content !== undefined ? { content: { contains: query.content } } : {}),
    };
    const skip = (query.page - 1) * query.limit;
    const [total, items] = await Promise.all([
      this.db.tag.count({ where }),
      this.db.tag.findMany({
        where,
        include: TAG_WITH_COVER_INCLUDE,
        skip,
        take: query.limit,
        orderBy: [{ id: 'desc' }, { content: 'asc' }],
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
      include: TAG_WITH_ENABLED_WORK_COUNT_INCLUDE,
      orderBy: [{ id: 'desc' }],
    });
    return items.map((item) => this.mapper.toAdminAllItem(item));
  }

  async create(input: AdminTagSaveBody): Promise<AdminTagCreateOutput> {
    const existing = await this.findActiveByContent(input.content);
    if (existing) {
      throw new AppError('TAG_CONFLICT');
    }
    try {
      const coverId = input.coverId ?? null;
      const now = new Date();
      const created = await this.db.$transaction(async (tx) => {
        const tag = await tx.tag.create({
          data: {
            content: input.content,
            cover_id: coverId,
            created_at: now,
            updated_at: now,
          },
        });
        if (coverId !== null) {
          await this.resourcesService.enableInTx(coverId, tx);
        }
        return tag;
      });
      return { id: created.id };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async update(id: number, input: AdminTagSaveBody): Promise<void> {
    const tag = await this.findActiveById(id);
    if (!tag) {
      throw new AppError('TAG_NOT_FOUND');
    }
    if (input.content !== tag.content) {
      const existing = await this.findActiveByContent(input.content);
      if (existing) {
        throw new AppError('TAG_CONFLICT');
      }
    }
    try {
      const now = new Date();
      await this.db.$transaction(async (tx) => {
        await tx.tag.update({
          where: { id },
          data: {
            content: input.content,
            ...(input.coverId !== undefined ? { cover_id: input.coverId } : {}),
            updated_at: now,
          },
        });
        await this.resourcesService.swapResourceInTx(input.coverId, tag.cover_id, tx);
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  /** 直接做轻量 work.count 校验，避免反向依赖 WorksModule 形成循环依赖。 */
  async syncWorks(
    tagId: number,
    bindings: ReadonlyArray<AdminTagWorkBinding>,
  ): Promise<AdminTagSyncWorksOutput> {
    const tag = await this.findActiveById(tagId);
    if (!tag) {
      throw new AppError('TAG_NOT_FOUND');
    }

    const deduplicated = new Map<number, boolean>();
    for (const binding of bindings) {
      deduplicated.set(binding.workId, binding.bound);
    }
    const workIds = [...deduplicated.keys()];
    if (workIds.length === 0) {
      return { added: 0, removed: 0 };
    }

    const validCount = await this.db.work.count({
      where: {
        id: { in: workIds },
        deleted_at: null,
      },
    });
    if (validCount !== workIds.length) {
      throw new AppError('BAD_REQUEST', '存在无效或已删除的作品 ID');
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
      const added =
        bindWorkIds.length > 0
          ? (
              await tx.workTags.createMany({
                data: bindWorkIds.map((workId) => ({ work_id: workId, tag_id: tagId })),
                skipDuplicates: true,
              })
            ).count
          : 0;
      const removed =
        unbindWorkIds.length > 0
          ? (
              await tx.workTags.deleteMany({
                where: { tag_id: tagId, work_id: { in: unbindWorkIds } },
              })
            ).count
          : 0;
      return { added, removed };
    });
  }

  async delete(id: number): Promise<void> {
    const tag = await this.findActiveById(id);
    if (!tag) {
      throw new AppError('TAG_NOT_FOUND');
    }
    const bindCount = await this.db.workTags.count({
      where: {
        tag_id: id,
        tag: { deleted_at: null },
      },
    });
    if (bindCount > 0) {
      throw new AppError('TAG_IN_USE');
    }
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.tag.update({
        where: { id },
        data: { deleted_at: now },
      });
      await this.resourcesService.disableInTx([tag.cover_id], tx);
    });
  }

  async countValidTagsByIds(ids: ReadonlyArray<number>): Promise<number> {
    if (ids.length === 0) return 0;
    return this.db.tag.count({
      where: {
        id: { in: [...ids] },
        deleted_at: null,
      },
    });
  }

  async findActiveTagsByIds(ids: ReadonlyArray<number>): Promise<Array<Tag>> {
    if (ids.length === 0) return [];
    return this.db.tag.findMany({
      where: {
        id: { in: [...ids] },
        deleted_at: null,
      },
    });
  }

  async findTagContentsByIds(ids: ReadonlyArray<number>): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.tag.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, content: true },
    });
    return new Map(rows.map((row) => [row.id, row.content]));
  }

  async hasCompleteActiveEndingTags(): Promise<boolean> {
    const tags = await this.db.tag.findMany({
      where: {
        deleted_at: null,
        OR: ENDING_TAG_NAMES.map((name) => ({
          content: { equals: name, mode: 'insensitive' },
        })),
      },
      select: { content: true },
    });
    return splitClassificationTags(tags).hasCompleteEndings;
  }

  private async findActiveById(id: number): Promise<Tag | null> {
    return this.db.tag.findFirst({
      where: { id, deleted_at: null },
    });
  }

  private async findActiveByContent(content: string): Promise<Tag | null> {
    return this.db.tag.findFirst({
      where: { content, deleted_at: null },
    });
  }
}
