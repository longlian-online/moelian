import { Inject, Injectable } from '@nestjs/common';

import type {
  AdminWorkSortKey,
  PublicWorkSort,
  SortOrder,
  TagMatchMode,
} from '@moelian/contracts/common';
import type {
  ContentType,
  DbClient,
  LengthType,
  Prisma,
  Resource,
  SerialStatus,
  Status,
  Work,
} from '@moelian/db';
import { Status as DbStatus, Prisma as PrismaNamespace } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export type WorkWithCoverAndTags = Work & {
  Cover: Resource | null;
  workTags: Array<{
    tag: {
      id: number;
      content: string;
    };
  }>;
};

const WORK_INCLUDE = {
  Cover: true,
  workTags: {
    where: { tag: { deleted_at: null } },
    select: {
      tag: {
        select: { id: true, content: true },
      },
    },
  },
} satisfies Prisma.WorkInclude;

export interface ListPublicWorksParams {
  readonly contentType: ContentType;
  readonly page: number;
  readonly limit: number;
  readonly key?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly tagMatchMode?: TagMatchMode;
  readonly sortType: PublicWorkSort;
}

export interface ListAdminWorksParams {
  readonly id?: number;
  readonly contentType?: ContentType;
  readonly lengthType?: LengthType;
  readonly status?: Status;
  readonly typeId?: number;
  readonly serialStatus?: SerialStatus;
  readonly author?: string;
  readonly title?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly boundToTagId?: number;
  readonly boundToTag?: boolean;
  readonly sortBy?: AdminWorkSortKey;
  readonly sortOrder?: SortOrder;
  readonly page: number;
  readonly limit: number;
}

export interface CreateWorkRecordInput {
  readonly bizNo: string;
  readonly title: string;
  readonly typeId?: number;
  readonly contentType: ContentType;
  readonly author: string;
  readonly group?: string | null;
  readonly description: string;
  readonly lengthType: LengthType;
  readonly creatorId: number;
}

export interface UpdateWorkRecordInput {
  readonly title: string;
  readonly typeId?: number;
  readonly contentType: ContentType;
  readonly author: string;
  readonly group?: string | null;
  readonly description: string;
  readonly lengthType: LengthType;
  readonly serialStatus: SerialStatus;
}

const buildAdminOrderBy = (
  sortBy?: AdminWorkSortKey,
  sortOrder?: SortOrder,
): Array<Prisma.WorkOrderByWithRelationInput> => {
  if (!sortBy || !sortOrder || sortBy === 'bound') {
    return [{ id: 'desc' }];
  }
  const field = sortBy === 'contentType' ? 'content_type' : sortBy;
  return [{ [field]: sortOrder }, { id: 'desc' }];
};

@Injectable()
export class WorksRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async findActiveById(id: number): Promise<Work | null> {
    return this.db.work.findFirst({
      where: { id, deleted_at: null },
    });
  }

  async findActiveWithCoverAndTags(id: number): Promise<WorkWithCoverAndTags | null> {
    return this.db.work.findFirst({
      where: { id, deleted_at: null },
      include: WORK_INCLUDE,
    });
  }

  async findPublishedWithCoverAndTags(id: number): Promise<WorkWithCoverAndTags | null> {
    return this.db.work.findFirst({
      where: { id, status: DbStatus.Enable, deleted_at: null },
      include: WORK_INCLUDE,
    });
  }

  async countByTitle(title: string, excludeId?: number): Promise<number> {
    return this.db.work.count({
      where: {
        title,
        deleted_at: null,
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
    });
  }

  async create(data: CreateWorkRecordInput): Promise<Work> {
    return this.db.work.create({
      data: {
        biz_no: data.bizNo,
        title: data.title,
        type_id: data.typeId ?? null,
        content_type: data.contentType,
        author: data.author,
        group: data.group ?? null,
        description: data.description,
        length_type: data.lengthType,
        creator_id: data.creatorId,
        status: DbStatus.Disable,
      },
    });
  }

  async updateById(id: number, data: UpdateWorkRecordInput): Promise<void> {
    await this.db.work.update({
      where: { id },
      data: {
        title: data.title,
        ...(data.typeId !== undefined ? { type_id: data.typeId } : {}),
        content_type: data.contentType,
        author: data.author,
        ...(data.group !== undefined ? { group: data.group } : {}),
        description: data.description,
        length_type: data.lengthType,
        serial_status: data.serialStatus,
      },
    });
  }

  async updateCoverWithResource(
    workId: number,
    coverId: number,
    previousCoverId: number | null,
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.work.update({
        where: { id: workId },
        data: { cover_id: coverId },
      });
      await tx.resource.update({
        where: { id: coverId },
        data: { status: DbStatus.Enable },
      });
      if (previousCoverId !== null && previousCoverId !== coverId) {
        await tx.resource.update({
          where: { id: previousCoverId },
          data: { status: DbStatus.Disable },
        });
      }
    });
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    await this.db.work.update({
      where: { id },
      data: { status },
    });
  }

  async replaceWorkTags(workId: number, tagIds: ReadonlyArray<number>): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.workTags.deleteMany({
        where: { work_id: workId },
      });
      if (tagIds.length > 0) {
        const now = new Date();
        await tx.workTags.createMany({
          data: tagIds.map((tagId) => ({
            work_id: workId,
            tag_id: tagId,
            created_at: now,
          })),
          skipDuplicates: true,
        });
      }
    });
  }

  async softDeleteWithCover(workId: number, coverId: number | null, now: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.work.update({
        where: { id: workId },
        data: { deleted_at: now },
      });
      if (coverId !== null) {
        await tx.resource.update({
          where: { id: coverId },
          data: { status: DbStatus.Disable },
        });
      }
    });
  }

  async listForPublic(
    params: ListPublicWorksParams,
  ): Promise<{ readonly items: Array<WorkWithCoverAndTags>; readonly total: number }> {
    const tagMatchMode = params.tagMatchMode ?? 'ALL';
    const where: Prisma.WorkWhereInput = {
      content_type: params.contentType,
      deleted_at: null,
      status: DbStatus.Enable,
    };

    if (params.key) {
      where.OR = [{ title: { contains: params.key } }, { author: { contains: params.key } }];
    }

    const tags = params.tags;
    if (tags && tags.length > 0) {
      const existingTags = await this.db.tag.findMany({
        where: { content: { in: [...tags] }, deleted_at: null },
        select: { content: true },
      });
      if (existingTags.length !== tags.length) {
        return { items: [], total: 0 };
      }
      const tagFilters = tags.map((tagContent) => ({
        workTags: {
          some: {
            tag: { content: tagContent, deleted_at: null },
          },
        },
      }));
      where.AND = [tagMatchMode === 'ANY' ? { OR: tagFilters } : { AND: tagFilters }];
    }

    const skip = (params.page - 1) * params.limit;
    const take = params.limit;

    if (params.sortType === 'UPDATE') {
      const filters: Array<Prisma.Sql> = [
        PrismaNamespace.sql`w."content_type" = ${params.contentType}::"ContentType"`,
        PrismaNamespace.sql`w."status" = 'Enable'`,
        PrismaNamespace.sql`w."deleted_at" IS NULL`,
      ];
      if (params.key) {
        const pattern = `%${params.key}%`;
        filters.push(
          PrismaNamespace.sql`(w."title" LIKE ${pattern} OR w."author" LIKE ${pattern})`,
        );
      }
      if (tags && tags.length > 0) {
        const tagSqlFilters = tags.map(
          (tag) => PrismaNamespace.sql`EXISTS (
            SELECT 1
            FROM "WorkTags" wt
            JOIN "Tag" t ON t."id" = wt."tag_id"
            WHERE wt."work_id" = w."id"
              AND t."content" = ${tag}
              AND t."deleted_at" IS NULL
          )`,
        );
        if (tagMatchMode === 'ANY') {
          filters.push(PrismaNamespace.sql`(${PrismaNamespace.join(tagSqlFilters, ' OR ')})`);
        } else {
          filters.push(...tagSqlFilters);
        }
      }

      const [orderedWorks, total] = await Promise.all([
        this.db.$queryRaw<Array<{ id: number }>>(PrismaNamespace.sql`
          WITH candidates AS (
            SELECT w."id" FROM "Work" w WHERE ${PrismaNamespace.join(filters, ' AND ')}
          )
          SELECT w."id" FROM candidates w
          LEFT JOIN (
            SELECT DISTINCT ON (c."work_id") c."work_id", c."created_at"
            FROM "Chapter" c
            JOIN candidates candidate ON candidate."id" = c."work_id"
            WHERE c."status" = 'Enable' AND c."deleted_at" IS NULL
            ORDER BY c."work_id", c."id" DESC
          ) latest ON latest."work_id" = w."id"
          ORDER BY latest."created_at" DESC NULLS LAST, w."id" DESC
          LIMIT ${take} OFFSET ${skip}
        `),
        this.db.work.count({ where }),
      ]);

      if (orderedWorks.length === 0) {
        return { items: [], total };
      }

      const items = await this.db.work.findMany({
        include: WORK_INCLUDE,
        where: { ...where, id: { in: orderedWorks.map((item) => item.id) } },
      });
      const order = new Map(orderedWorks.map((item, index) => [item.id, index]));
      items.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      return { items, total };
    }

    const [items, total] = await Promise.all([
      this.db.work.findMany({
        include: WORK_INCLUDE,
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take,
      }),
      this.db.work.count({ where }),
    ]);

    return { items, total };
  }

  async listRecommendationsByTags(
    workId: number,
    limit: number,
  ): Promise<Array<WorkWithCoverAndTags>> {
    const tags = await this.db.workTags.findMany({
      where: { work_id: workId },
      select: { tag_id: true },
    });
    if (tags.length === 0) return [];
    const tagIds = tags.map((item) => item.tag_id);

    const similarWorks = await this.db.workTags.groupBy({
      by: ['work_id'],
      where: {
        tag_id: { in: tagIds },
        work_id: { not: workId },
        work: {
          deleted_at: null,
          status: DbStatus.Enable,
        },
      },
      _count: { tag_id: true },
      orderBy: { _count: { tag_id: 'desc' } },
      take: limit,
    });
    if (similarWorks.length === 0) return [];

    const workIds = similarWorks.map((item) => item.work_id);
    const orderMap = new Map(similarWorks.map((item, index) => [item.work_id, index]));
    const works = await this.db.work.findMany({
      where: { id: { in: workIds } },
      include: WORK_INCLUDE,
    });
    works.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
    return works;
  }

  async listForAdmin(
    params: ListAdminWorksParams,
  ): Promise<{ readonly items: Array<WorkWithCoverAndTags>; readonly total: number }> {
    const where: Prisma.WorkWhereInput = {
      deleted_at: null,
      ...(params.id !== undefined ? { id: params.id } : {}),
      ...(params.contentType !== undefined ? { content_type: params.contentType } : {}),
      ...(params.lengthType !== undefined ? { length_type: params.lengthType } : {}),
      ...(params.status !== undefined ? { status: params.status } : {}),
      ...(params.typeId !== undefined ? { type_id: params.typeId } : {}),
      ...(params.serialStatus !== undefined ? { serial_status: params.serialStatus } : {}),
      ...(params.title !== undefined ? { title: { contains: params.title } } : {}),
      ...(params.author !== undefined ? { author: { contains: params.author } } : {}),
    };

    if (params.boundToTagId !== undefined && params.boundToTag !== undefined) {
      where.workTags = params.boundToTag
        ? { some: { tag_id: params.boundToTagId } }
        : { none: { tag_id: params.boundToTagId } };
    }

    const skip = (params.page - 1) * params.limit;
    const take = params.limit;
    const orderBy = buildAdminOrderBy(params.sortBy, params.sortOrder);

    const tags = params.tags;
    if (tags && tags.length > 0) {
      const existingTags = await this.db.tag.findMany({
        where: { content: { in: [...tags] }, deleted_at: null },
        select: { content: true },
      });
      if (existingTags.length !== tags.length) {
        return { total: 0, items: [] };
      }
      const matchWorkIds = await this.db.workTags.findMany({
        where: {
          tag: { content: { in: [...tags] }, deleted_at: null },
          work: { deleted_at: null },
        },
        select: { work_id: true, tag_id: true },
        distinct: ['work_id', 'tag_id'],
      });
      const workTagCountMap = new Map<number, number>();
      for (const item of matchWorkIds) {
        workTagCountMap.set(item.work_id, (workTagCountMap.get(item.work_id) ?? 0) + 1);
      }
      const workIds = [...workTagCountMap.entries()]
        .filter(([, count]) => count === tags.length)
        .map(([workId]) => workId);
      if (workIds.length === 0) {
        return { total: 0, items: [] };
      }
      const taggedWhere: Prisma.WorkWhereInput = { ...where, id: { in: workIds } };
      const [total, items] = await Promise.all([
        this.db.work.count({ where: taggedWhere }),
        this.db.work.findMany({
          include: WORK_INCLUDE,
          where: taggedWhere,
          skip,
          take,
          orderBy,
        }),
      ]);
      return { total, items };
    }

    if (
      params.sortBy === 'bound' &&
      params.sortOrder !== undefined &&
      params.boundToTagId !== undefined
    ) {
      return this.listForAdminOrderByBinding({
        where,
        tagId: params.boundToTagId,
        order: params.sortOrder,
        skip,
        take,
      });
    }

    const [total, items] = await Promise.all([
      this.db.work.count({ where }),
      this.db.work.findMany({
        include: WORK_INCLUDE,
        where,
        skip,
        take,
        orderBy,
      }),
    ]);
    return { total, items };
  }

  private async listForAdminOrderByBinding(params: {
    readonly where: Prisma.WorkWhereInput;
    readonly tagId: number;
    readonly order: SortOrder;
    readonly skip: number;
    readonly take: number;
  }): Promise<{ readonly items: Array<WorkWithCoverAndTags>; readonly total: number }> {
    const boundWhere: Prisma.WorkWhereInput = {
      ...params.where,
      workTags: { some: { tag_id: params.tagId } },
    };
    const unboundWhere: Prisma.WorkWhereInput = {
      ...params.where,
      workTags: { none: { tag_id: params.tagId } },
    };
    const [boundTotal, unboundTotal] = await Promise.all([
      this.db.work.count({ where: boundWhere }),
      this.db.work.count({ where: unboundWhere }),
    ]);

    const groups =
      params.order === 'asc'
        ? [
            { where: boundWhere, total: boundTotal },
            { where: unboundWhere, total: unboundTotal },
          ]
        : [
            { where: unboundWhere, total: unboundTotal },
            { where: boundWhere, total: boundTotal },
          ];

    const segments: Array<{
      readonly where: Prisma.WorkWhereInput;
      readonly skip: number;
      readonly take: number;
    }> = [];
    let offset = params.skip;
    let remaining = params.take;
    for (const group of groups) {
      if (remaining <= 0) break;
      if (offset >= group.total) {
        offset -= group.total;
        continue;
      }
      const size = Math.min(remaining, group.total - offset);
      segments.push({ where: group.where, skip: offset, take: size });
      offset = 0;
      remaining -= size;
    }

    const pages = await Promise.all(
      segments.map((segment) =>
        this.db.work.findMany({
          include: WORK_INCLUDE,
          where: segment.where,
          skip: segment.skip,
          take: segment.take,
          orderBy: { id: 'desc' },
        }),
      ),
    );
    return { total: boundTotal + unboundTotal, items: pages.flat() };
  }
}
