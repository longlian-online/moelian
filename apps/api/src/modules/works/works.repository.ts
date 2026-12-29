import { randomInt } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { AdminWorkListItem, AdminWorkListQuery } from '@moelian/contracts/admin';
import {
  DAY_MS,
  parsePositiveInt32,
  parseWorkSearchQuery,
  SITE_TIME_ZONE,
} from '@moelian/contracts/common';
import type { AdminWorkSortKey, SortOrder } from '@moelian/contracts/common';
import type { PublicWorkListQuery, PublicWorkPopularQuery } from '@moelian/contracts/public';
import type { Chapter, ContentType, DbClient } from '@moelian/db';
import { containsFilter, Prisma, PublishStatus, WORK_SEARCH_OMIT } from '@moelian/db';

import { buildPublicWorkSearchPageSql, buildPublicWorkSuggestSql } from './work-search.helper.ts';
import type { PublicWorkSearchPageRow } from './work-search.helper.ts';

const HOUR_MS = 60 * 60 * 1000;
const PUBLIC_SUGGEST_LIMIT = 8;

const WORK_SUGGESTION_SELECT = {
  id: true,
  title: true,
  author: true,
  group: true,
  content_type: true,
  cover: true,
} satisfies Prisma.WorkSelect;

export type WorkSuggestionRow = Prisma.WorkGetPayload<{
  select: typeof WORK_SUGGESTION_SELECT;
}>;

export const WORK_INCLUDE = {
  cover: true,
  workTags: {
    where: { tag: { deleted_at: null } },
    select: {
      tag: {
        select: { id: true, name: true, kind: true },
      },
    },
    orderBy: { tag_id: 'asc' },
  },
} satisfies Prisma.WorkInclude;

export const WORK_COVER_ONLY_INCLUDE = {
  cover: true,
} satisfies Prisma.WorkInclude;

export type WorkWithCover = Prisma.WorkGetPayload<{
  include: typeof WORK_COVER_ONLY_INCLUDE;
}>;

export type WorkWithCoverAndTags = Prisma.WorkGetPayload<{
  include: typeof WORK_INCLUDE;
  omit: typeof WORK_SEARCH_OMIT;
}>;

export interface TimelineChapterUpdateRow {
  site_date: string;
  work_id: number;
  chapter_id: number;
  chapter_title: string;
  chapter_sort_order: number;
  published_at: Date;
}

export type WorkHealthCounts = Pick<
  AdminWorkListItem,
  'publishedChapterCount' | 'totalChapterCount' | 'readyDraftChapterCount' | 'classificationCount'
>;

export type LatestPublishedChapterSummary = Pick<
  Chapter,
  'id' | 'work_id' | 'title' | 'sort_order'
> & {
  published_count: number;
};

export type PublicChapterIndexRow = Pick<
  Chapter,
  'id' | 'title' | 'sort_order' | 'page_count' | 'word_count'
>;

interface ChapterHealthSqlRow {
  work_id: number;
  total_count: number;
  published_count: number;
  ready_draft_count: number;
}

const READY_DRAFT_CHAPTER_WHERE: Prisma.ChapterWhereInput = {
  deleted_at: null,
  status: PublishStatus.Draft,
  product_id: { not: null },
};

const buildAdminWhere = (params: AdminWorkListQuery): Prisma.WorkWhereInput => {
  const where: Prisma.WorkWhereInput = {
    deleted_at: null,
    status: params.status,
    content_type: params.contentType,
    length_type: params.lengthType,
    serial_status: params.serialStatus,
  };

  const andConditions: Array<Prisma.WorkWhereInput> = [];

  const qFilter = containsFilter(params.q, 'insensitive');
  if (qFilter && params.q !== undefined) {
    const orConditions: Array<Prisma.WorkWhereInput> = [
      { title: qFilter },
      { author: qFilter },
      { group: qFilter },
    ];
    const parsedId = parsePositiveInt32(params.q);
    if (parsedId !== null) {
      orConditions.push({ id: parsedId });
    }
    andConditions.push({ OR: orConditions });
  }

  if (params.tagIds && params.tagIds.length > 0) {
    const uniqueTagIds = [...new Set(params.tagIds)];
    for (const tagId of uniqueTagIds) {
      andConditions.push({
        workTags: {
          some: {
            tag_id: tagId,
            tag: { deleted_at: null },
          },
        },
      });
    }
  }

  if (params.hasReadyDraft !== undefined) {
    andConditions.push(
      params.hasReadyDraft
        ? { chapters: { some: READY_DRAFT_CHAPTER_WHERE } }
        : { chapters: { none: READY_DRAFT_CHAPTER_WHERE } },
    );
  }

  if (params.boundToTagId !== undefined && params.boundToTag !== undefined) {
    andConditions.push(
      params.boundToTag
        ? { workTags: { some: { tag_id: params.boundToTagId } } }
        : { workTags: { none: { tag_id: params.boundToTagId } } },
    );
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  return where;
};

const buildAdminNativeOrderBy = (
  sort: AdminWorkSortKey,
  order: SortOrder,
): Array<Prisma.WorkOrderByWithRelationInput> => {
  switch (sort) {
    case 'createdAt':
      return [{ created_at: order }, { id: 'desc' }];
    case 'updatedAt':
      return [{ updated_at: order }, { id: 'desc' }];
    case 'lastChapterPublishedAt':
      return [{ last_chapter_published_at: { sort: order, nulls: 'last' } }, { id: 'desc' }];
    case 'title':
      return [{ title: order }, { id: 'desc' }];
    case 'viewCount':
    case 'chapterViewCount':
    case 'bound':
    default:
      return [{ id: 'desc' }];
  }
};

const sortByOrderedIds = <T extends { id: number }>(
  items: Array<T>,
  orderedIds: Array<number>,
): Array<T> => {
  const orderMap = new Map(orderedIds.map((id, index) => [id, index]));
  return items.toSorted((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
};

@Injectable()
export class WorksRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async listForPublic(
    params: PublicWorkListQuery,
  ): Promise<{ items: Array<WorkWithCoverAndTags>; total: number }> {
    const tagMatchMode = params.tagMatchMode ?? 'ALL';
    const tags = params.tags;
    const uniqueTags = tags && tags.length > 0 ? [...new Set(tags)] : undefined;
    let tagIds: Array<number> | undefined;
    if (uniqueTags) {
      const existingTags = await this.db.tag.findMany({
        where: { name: { in: uniqueTags }, deleted_at: null },
        select: { id: true },
      });
      if (existingTags.length !== uniqueTags.length) {
        return { items: [], total: 0 };
      }
      tagIds = existingTags.map((tag) => tag.id);
    }

    const skip = (params.page - 1) * params.limit;
    const take = params.limit;
    const parsedSearch = parseWorkSearchQuery(params.key ?? '');
    if (parsedSearch.mode !== 'empty') {
      const [row] = await this.db.$queryRaw<Array<PublicWorkSearchPageRow>>(
        buildPublicWorkSearchPageSql({
          parsed: parsedSearch,
          contentType: params.contentType,
          tagIds,
          tagMatchMode,
          sortType: params.sortType,
          skip,
          take,
        }),
      );
      const total = row?.total ?? 0;
      const ids = row?.ids ?? [];
      if (ids.length === 0) {
        return { items: [], total };
      }
      const items = await this.findPublishedByOrderedIds(ids);
      return { items, total };
    }

    const where: Prisma.WorkWhereInput = {
      content_type: params.contentType,
      deleted_at: null,
      status: PublishStatus.Published,
    };

    if (uniqueTags) {
      const tagFilters = uniqueTags.map((tagName) => ({
        workTags: {
          some: {
            tag: { name: tagName, deleted_at: null },
          },
        },
      }));
      where.AND = [tagMatchMode === 'ANY' ? { OR: tagFilters } : { AND: tagFilters }];
    }

    const orderBy: Array<Prisma.WorkOrderByWithRelationInput> =
      params.sortType === 'UPDATE'
        ? [{ last_chapter_published_at: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }]
        : [{ created_at: 'desc' }, { id: 'desc' }];

    const [items, total] = await Promise.all([
      this.db.work.findMany({
        include: WORK_INCLUDE,
        omit: WORK_SEARCH_OMIT,
        where,
        orderBy,
        skip,
        take,
      }),
      this.db.work.count({ where }),
    ]);

    return { items, total };
  }

  async listPopularForPublic(
    params: PublicWorkPopularQuery,
    now: Date = new Date(),
  ): Promise<Array<WorkWithCoverAndTags>> {
    const currentHourMs = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
    const currentHourStart = new Date(currentHourMs);
    const windowStart = new Date(currentHourMs - DAY_MS);
    const typeFilter = params.contentType
      ? Prisma.sql`AND w."content_type" = ${params.contentType}::"ContentType"`
      : Prisma.empty;
    const excludeFilter =
      params.excludeId !== undefined ? Prisma.sql`AND w."id" <> ${params.excludeId}` : Prisma.empty;

    const rows = await this.db.$queryRaw<Array<{ id: number }>>(Prisma.sql`
      WITH candidates AS (
        SELECT w."id", w."last_chapter_published_at"
        FROM "Work" w
        WHERE w."status" = ${PublishStatus.Published}::"PublishStatus"
          AND w."deleted_at" IS NULL
          ${typeFilter}
          ${excludeFilter}
      )
      SELECT w."id"::integer AS id
      FROM candidates w
      LEFT JOIN (
        SELECT m."work_id",
               SUM(m."chapter_views") AS chapter_views,
               SUM(m."chapter_completions") AS chapter_completions
        FROM "WorkHourlyMetric" m
        JOIN candidates candidate ON candidate."id" = m."work_id"
        WHERE m."stat_hour" >= ${windowStart}
          AND m."stat_hour" < ${currentHourStart}
        GROUP BY m."work_id"
      ) stats ON stats."work_id" = w."id"
      ORDER BY COALESCE(stats.chapter_views, 0) DESC,
               COALESCE(stats.chapter_completions, 0) DESC,
               w."last_chapter_published_at" DESC NULLS LAST,
               w."id" DESC
      LIMIT ${params.limit}
    `);
    if (rows.length === 0) return [];

    return this.findPublishedByOrderedIds(rows.map((row) => row.id));
  }

  async suggestForPublic(key: string): Promise<Array<WorkSuggestionRow>> {
    const parsedSearch = parseWorkSearchQuery(key);
    if (parsedSearch.mode === 'empty') return [];

    const rows = await this.db.$queryRaw<Array<{ id: number }>>(
      buildPublicWorkSuggestSql(parsedSearch, PUBLIC_SUGGEST_LIMIT),
    );
    return this.findPublishedSuggestionsByOrderedIds(rows.map((row) => row.id));
  }

  async listLatestPublishedChaptersByWorkIds(
    workIds: Array<number>,
  ): Promise<Map<number, LatestPublishedChapterSummary>> {
    if (workIds.length === 0) return new Map();
    const rows = await this.db.$queryRaw<Array<LatestPublishedChapterSummary>>(Prisma.sql`
      SELECT DISTINCT ON ("work_id")
        "id"::integer AS id,
        "work_id"::integer AS work_id,
        "title",
        "sort_order"::integer AS sort_order,
        COUNT(*) OVER (PARTITION BY "work_id")::integer AS published_count
      FROM "Chapter"
      WHERE "work_id" = ANY(${workIds}::integer[])
        AND "status" = 'Published'
        AND "deleted_at" IS NULL
      ORDER BY "work_id", "sort_order" DESC, "id" DESC
    `);
    return new Map(rows.map((row) => [row.work_id, row]));
  }

  async listPublishedChaptersForWork(workId: number): Promise<Array<PublicChapterIndexRow>> {
    return this.db.chapter.findMany({
      where: {
        work_id: workId,
        status: PublishStatus.Published,
        deleted_at: null,
      },
      orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        title: true,
        sort_order: true,
        page_count: true,
        word_count: true,
      },
    });
  }

  async findFirstPublishedChapterId(workId: number): Promise<number | null> {
    const chapter = await this.db.chapter.findFirst({
      where: {
        work_id: workId,
        status: PublishStatus.Published,
        deleted_at: null,
      },
      orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    return chapter?.id ?? null;
  }

  async findFirstPublishedChapterIdsByWorkIds(
    workIds: ReadonlyArray<number>,
  ): Promise<Map<number, number>> {
    const uniqueIds = [...new Set(workIds)];
    if (uniqueIds.length === 0) return new Map();

    const rows = await this.db.$queryRaw<Array<{ work_id: number; id: number }>>(Prisma.sql`
      SELECT DISTINCT ON ("work_id")
        "work_id"::integer AS work_id,
        "id"::integer AS id
      FROM "Chapter"
      WHERE "work_id" = ANY(${uniqueIds}::integer[])
        AND "status" = 'Published'::"PublishStatus"
        AND "deleted_at" IS NULL
      ORDER BY "work_id", "sort_order" ASC, "id" ASC
    `);
    return new Map(rows.map((row) => [row.work_id, row.id]));
  }

  // shortcut: Chapter 当前无 published_at 领头索引，章节过万后需补部分索引 (published_at DESC) WHERE status = 'Published' AND deleted_at IS NULL
  async listTimelineChapterUpdates(
    start: Date,
    end: Date,
    contentType?: ContentType,
  ): Promise<Array<TimelineChapterUpdateRow>> {
    const contentTypeClause = contentType
      ? Prisma.sql`AND w."content_type" = ${contentType}::"ContentType"`
      : Prisma.empty;
    return this.db.$queryRaw<Array<TimelineChapterUpdateRow>>(Prisma.sql`
      WITH scoped AS (
        SELECT
          to_char(c."published_at" AT TIME ZONE ${SITE_TIME_ZONE}, 'YYYY-MM-DD') AS site_date,
          c."work_id"::integer AS work_id,
          c."id"::integer AS chapter_id,
          c."title" AS chapter_title,
          c."sort_order"::integer AS chapter_sort_order,
          c."published_at" AS published_at
        FROM "Chapter" c
        INNER JOIN "Work" w ON w."id" = c."work_id"
        WHERE c."status" = ${PublishStatus.Published}::"PublishStatus"
          AND c."deleted_at" IS NULL
          AND c."published_at" >= ${start}
          AND c."published_at" < ${end}
          AND w."status" = ${PublishStatus.Published}::"PublishStatus"
          AND w."deleted_at" IS NULL
          ${contentTypeClause}
      )
      SELECT DISTINCT ON (site_date, work_id)
        site_date,
        work_id,
        chapter_id,
        chapter_title,
        chapter_sort_order,
        published_at
      FROM scoped
      ORDER BY
        site_date DESC,
        work_id,
        published_at DESC,
        chapter_sort_order DESC,
        chapter_id DESC
    `);
  }

  // shortcut: 采用 COUNT + OFFSET 随机抽样，作品过万后可切换为索引范围采样
  async pickRandomPublishedWork(
    excludeWorkIds?: ReadonlyArray<number>,
    contentType?: ContentType,
  ): Promise<WorkWithCoverAndTags | null> {
    const baseWhere: Prisma.WorkWhereInput = {
      status: PublishStatus.Published,
      deleted_at: null,
      ...(contentType ? { content_type: contentType } : {}),
    };
    const uniqueExcludeIds =
      excludeWorkIds && excludeWorkIds.length > 0 ? [...new Set(excludeWorkIds)] : [];

    const pickFromWhere = async (
      where: Prisma.WorkWhereInput,
    ): Promise<WorkWithCoverAndTags | null> => {
      const total = await this.db.work.count({ where });
      if (total === 0) return null;
      const offset = randomInt(0, total);
      const picked = await this.db.work.findFirst({
        where,
        include: WORK_INCLUDE,
        orderBy: { id: 'asc' },
        skip: offset,
      });
      if (picked) return picked;
      return this.db.work.findFirst({
        where,
        include: WORK_INCLUDE,
        orderBy: { id: 'asc' },
      });
    };

    if (uniqueExcludeIds.length > 0) {
      const filtered = await pickFromWhere({
        ...baseWhere,
        id: { notIn: uniqueExcludeIds },
      });
      if (filtered) return filtered;
    }

    return pickFromWhere(baseWhere);
  }

  async summarizeWorkHealth(workIds: Array<number>): Promise<Map<number, WorkHealthCounts>> {
    if (workIds.length === 0) return new Map();
    const [chapterRows, classificationGroups] = await Promise.all([
      this.db.$queryRaw<Array<ChapterHealthSqlRow>>(Prisma.sql`
        SELECT
          "work_id"::integer AS work_id,
          count(*)::integer AS total_count,
          count(*) FILTER (WHERE "status" = 'Published')::integer AS published_count,
          count(*) FILTER (WHERE "status" = 'Draft' AND "product_id" IS NOT NULL)::integer AS ready_draft_count
        FROM "Chapter"
        WHERE "work_id" = ANY(${workIds}::integer[])
          AND "deleted_at" IS NULL
        GROUP BY "work_id"
      `),
      this.db.readerClassificationSubmission.groupBy({
        by: ['work_id'],
        where: { work_id: { in: workIds } },
        _count: { _all: true },
      }),
    ]);

    const chapterMap = new Map(chapterRows.map((row) => [row.work_id, row]));
    const classificationMap = new Map(
      classificationGroups.map((group) => [group.work_id, group._count._all]),
    );

    const result = new Map<number, WorkHealthCounts>();
    for (const workId of workIds) {
      const ch = chapterMap.get(workId);
      result.set(workId, {
        publishedChapterCount: ch?.published_count ?? 0,
        totalChapterCount: ch?.total_count ?? 0,
        readyDraftChapterCount: ch?.ready_draft_count ?? 0,
        classificationCount: classificationMap.get(workId) ?? 0,
      });
    }
    return result;
  }

  async listAdminCandidateIds(params: AdminWorkListQuery): Promise<Array<number>> {
    const candidates = await this.db.work.findMany({
      where: buildAdminWhere(params),
      select: { id: true },
    });
    return candidates.map((item) => item.id);
  }

  async findByOrderedIds(orderedIds: Array<number>): Promise<Array<WorkWithCoverAndTags>> {
    if (orderedIds.length === 0) return [];
    const items = await this.db.work.findMany({
      where: { id: { in: orderedIds } },
      include: WORK_INCLUDE,
      omit: WORK_SEARCH_OMIT,
    });
    return sortByOrderedIds(items, orderedIds);
  }

  async findPublishedByOrderedIds(orderedIds: Array<number>): Promise<Array<WorkWithCoverAndTags>> {
    if (orderedIds.length === 0) return [];
    const items = await this.db.work.findMany({
      where: {
        id: { in: orderedIds },
        status: PublishStatus.Published,
        deleted_at: null,
      },
      include: WORK_INCLUDE,
      omit: WORK_SEARCH_OMIT,
    });
    return sortByOrderedIds(items, orderedIds);
  }

  async findPublishedSuggestionsByOrderedIds(
    orderedIds: Array<number>,
  ): Promise<Array<WorkSuggestionRow>> {
    if (orderedIds.length === 0) return [];
    const items = await this.db.work.findMany({
      where: {
        id: { in: orderedIds },
        status: PublishStatus.Published,
        deleted_at: null,
      },
      select: WORK_SUGGESTION_SELECT,
    });
    return sortByOrderedIds(items, orderedIds);
  }

  async listForAdmin(
    params: AdminWorkListQuery,
  ): Promise<{ items: Array<WorkWithCoverAndTags>; total: number }> {
    const where = buildAdminWhere(params);
    const skip = (params.page - 1) * params.limit;
    const take = params.limit;
    const sort: AdminWorkSortKey = params.sort ?? 'createdAt';
    const order: SortOrder = params.order ?? 'desc';

    if (sort === 'bound' && params.boundToTagId !== undefined) {
      return this.listForAdminOrderByBinding({
        where,
        tagId: params.boundToTagId,
        order,
        skip,
        take,
      });
    }

    const orderBy = buildAdminNativeOrderBy(sort, order);
    const [total, items] = await Promise.all([
      this.db.work.count({ where }),
      this.db.work.findMany({
        include: WORK_INCLUDE,
        omit: WORK_SEARCH_OMIT,
        where,
        skip,
        take,
        orderBy,
      }),
    ]);
    return { total, items };
  }

  private async listForAdminOrderByBinding(params: {
    where: Prisma.WorkWhereInput;
    tagId: number;
    order: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ items: Array<WorkWithCoverAndTags>; total: number }> {
    const boundWhere: Prisma.WorkWhereInput = {
      AND: [params.where, { workTags: { some: { tag_id: params.tagId } } }],
    };
    const unboundWhere: Prisma.WorkWhereInput = {
      AND: [params.where, { workTags: { none: { tag_id: params.tagId } } }],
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
      where: Prisma.WorkWhereInput;
      skip: number;
      take: number;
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
          omit: WORK_SEARCH_OMIT,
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
