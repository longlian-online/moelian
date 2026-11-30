import { Inject, Injectable } from '@nestjs/common';

import type { DbClient, Prisma, Resource, Tag } from '@moelian/db';
import { Status } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export type TagWithCover = Tag & {
  Cover: Resource | null;
};

export type TagWithCoverAndWorkCount = TagWithCover & {
  workTags: Array<{ id: number }>;
};

export interface ListTagsForAdminParams {
  readonly id?: number;
  readonly content?: string;
  readonly page: number;
  readonly limit: number;
}

@Injectable()
export class TagsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async listForAdmin(
    params: ListTagsForAdminParams,
  ): Promise<{ readonly items: Array<TagWithCover>; readonly total: number }> {
    const where: Prisma.TagWhereInput = {
      deleted_at: null,
      ...(params.id !== undefined ? { id: params.id } : {}),
      ...(params.content !== undefined ? { content: { contains: params.content } } : {}),
    };
    const skip = (params.page - 1) * params.limit;
    const [total, items] = await Promise.all([
      this.db.tag.count({ where }),
      this.db.tag.findMany({
        where,
        include: { Cover: true },
        skip,
        take: params.limit,
        orderBy: [{ id: 'desc' }, { content: 'asc' }],
      }),
    ]);
    return { items, total };
  }

  async listAllWithEnabledWorkCount(): Promise<Array<TagWithCoverAndWorkCount>> {
    return this.db.tag.findMany({
      where: { deleted_at: null },
      include: {
        Cover: true,
        workTags: {
          where: {
            work: {
              deleted_at: null,
              status: Status.Enable,
            },
          },
          select: { id: true },
        },
      },
      orderBy: [{ id: 'desc' }],
    });
  }

  async findActiveById(id: number): Promise<TagWithCover | null> {
    return this.db.tag.findFirst({
      where: { id, deleted_at: null },
      include: { Cover: true },
    });
  }

  async findActiveByContent(content: string): Promise<Tag | null> {
    return this.db.tag.findFirst({
      where: { content, deleted_at: null },
    });
  }

  async createWithCover(content: string, coverId: number | null, now: Date): Promise<Tag> {
    return this.db.$transaction(async (tx) => {
      const created = await tx.tag.create({
        data: {
          content,
          cover_id: coverId,
          created_at: now,
          updated_at: now,
        },
      });
      if (coverId !== null) {
        await tx.resource.update({
          where: { id: coverId },
          data: { status: Status.Enable },
        });
      }
      return created;
    });
  }

  async updateWithCover(
    id: number,
    data: {
      readonly content: string;
      readonly nextCoverId?: number | null;
      readonly previousCoverId?: number | null;
    },
    now: Date,
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.tag.update({
        where: { id },
        data: {
          content: data.content,
          ...(data.nextCoverId !== undefined ? { cover_id: data.nextCoverId } : {}),
          updated_at: now,
        },
      });
      if (typeof data.nextCoverId === 'number' && data.nextCoverId !== data.previousCoverId) {
        await tx.resource.update({
          where: { id: data.nextCoverId },
          data: { status: Status.Enable },
        });
      }
      if (
        typeof data.previousCoverId === 'number' &&
        data.nextCoverId !== undefined &&
        data.previousCoverId !== data.nextCoverId
      ) {
        await tx.resource.update({
          where: { id: data.previousCoverId },
          data: { status: Status.Disable },
        });
      }
    });
  }

  async countBoundWorks(tagId: number): Promise<number> {
    return this.db.workTags.count({
      where: {
        tag_id: tagId,
        tag: { deleted_at: null },
      },
    });
  }

  async softDeleteWithResource(id: number, coverId: number | null, now: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.tag.update({
        where: { id },
        data: { deleted_at: now },
      });
      if (coverId !== null) {
        await tx.resource.update({
          where: { id: coverId },
          data: { status: Status.Disable },
        });
      }
    });
  }

  async countValidWorksByIds(workIds: ReadonlyArray<number>): Promise<number> {
    if (workIds.length === 0) return 0;
    return this.db.work.count({
      where: {
        id: { in: [...workIds] },
        deleted_at: null,
      },
    });
  }

  async syncWorkBindings(
    tagId: number,
    bindWorkIds: ReadonlyArray<number>,
    unbindWorkIds: ReadonlyArray<number>,
  ): Promise<{ readonly added: number; readonly removed: number }> {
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
                where: { tag_id: tagId, work_id: { in: [...unbindWorkIds] } },
              })
            ).count
          : 0;
      return { added, removed };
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

  async findActiveByIds(ids: ReadonlyArray<number>): Promise<Array<Tag>> {
    if (ids.length === 0) return [];
    return this.db.tag.findMany({
      where: {
        id: { in: [...ids] },
        deleted_at: null,
      },
    });
  }
}
