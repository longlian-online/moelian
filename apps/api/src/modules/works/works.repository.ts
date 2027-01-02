import { randomInt } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { AdminWorkListItem, AdminWorkListQuery } from '@moelian/contracts/admin';
import type { AdminWorkSortKey, ContentType, SortOrder } from '@moelian/contracts/common';
import {
  DAY_MS,
  parsePositiveInt32,
  parseWorkSearchQuery,
  PublishStatus,
  SITE_TIME_ZONE,
} from '@moelian/contracts/common';
import type { PublicWorkListQuery, PublicWorkPopularQuery } from '@moelian/contracts/public';
import type { CollectionRowOf, DbClient, Models, Shape } from '@moelian/db';
import {
  and,
  EMPTY_SQL,
  notDeleted,
  optionalFilters,
  or,
  pgDateParam,
  pgIntArrayParam,
  sqlFragment,
  toContainsIlikePattern,
} from '@moelian/db';

import { buildPublicWorkSearchPagePlan, buildPublicWorkSuggestPlan } from './work-search.helper.ts';

const HOUR_MS = 60 * 60 * 1000;
const PUBLIC_SUGGEST_LIMIT = 8;

export type WorkSuggestionRow = CollectionRowOf<ReturnType<WorksRepository['withSuggestion']>>;

export type WorkWithCover = Shape<Models.public_Work, { '+': 'cover' }>;

export type WorkWithCoverAndTags = CollectionRowOf<ReturnType<WorksRepository['withCoverAndTags']>>;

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

export type LatestPublishedChapterSummary = Shape<
  Models.public_Chapter,
  { '+': 'id' | 'work_id' | 'title' | 'sort_order' }
> & {
  published_count: number;
};

export type PublicChapterIndexRow = Shape<
  Models.public_Chapter,
  { '+': 'id' | 'title' | 'sort_order' | 'page_count' | 'word_count' }
>;

const sortByOrderedIds = <T extends { id: number }>(
  items: Array<T>,
  orderedIds: Array<number>,
): Array<T> => {
  const orderMap = new Map(orderedIds.map((id, index) => [id, index]));
  return items.toSorted((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
};

@Injectable()
export class WorksRepository {
  readonly withCoverAndTags;
  readonly withSuggestion;

  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {
    this.withCoverAndTags = this.db.orm.public.Work.fragment((work) =>
      work
        .select(
          'id',
          'title',
          'content_type',
          'author',
          'group',
          'description',
          'serial_status',
          'length_type',
          'status',
          'published_at',
          'last_chapter_published_at',
          'cover_id',
          'created_at',
          'updated_at',
        )
        .include('cover')
        .include('workTags', (wt) =>
          wt
            .where((row) => row.tag.some({ deleted_at: null }))
            .select('tag_id')
            .include('tag', (tag) => tag.select('id', 'name', 'kind'))
            .orderBy((row) => row.tag_id.asc()),
        ),
    );
    this.withSuggestion = this.db.orm.public.Work.fragment((work) =>
      work.select('id', 'title', 'author', 'group', 'content_type').include('cover'),
    );
  }

  private scopeAdminWorks(params: AdminWorkListQuery) {
    const keywordPattern =
      params.q !== undefined && params.q.length > 0 ? toContainsIlikePattern(params.q) : undefined;
    const parsedId = params.q !== undefined ? parsePositiveInt32(params.q) : null;
    const uniqueTagIds =
      params.tagIds && params.tagIds.length > 0 ? [...new Set(params.tagIds)] : [];
    const { hasReadyDraft, boundToTagId, boundToTag } = params;

    return this.db.orm.public.Work.with(notDeleted)
      .with(
        optionalFilters({
          status: params.status,
          content_type: params.contentType,
          length_type: params.lengthType,
          serial_status: params.serialStatus,
        }),
      )
      .with((q) =>
        keywordPattern !== undefined
          ? q.where((w) =>
              or(
                w.title.ilike(keywordPattern),
                w.author.ilike(keywordPattern),
                w.group.ilike(keywordPattern),
                ...(parsedId !== null ? [w.id.eq(parsedId)] : []),
              ),
            )
          : undefined,
      )
      .with((q) =>
        uniqueTagIds.length > 0
          ? q.where((w) =>
              and(
                ...uniqueTagIds.map((tagId) =>
                  w.workTags.some((wt) =>
                    and(wt.tag_id.eq(tagId), wt.tag.some({ deleted_at: null })),
                  ),
                ),
              ),
            )
          : undefined,
      )
      .with((q) =>
        hasReadyDraft !== undefined
          ? q.where((w) =>
              w.chapters[hasReadyDraft ? 'some' : 'none']((c) =>
                and(
                  c.deleted_at.isNull(),
                  c.status.eq(PublishStatus.Draft),
                  c.product_id.isNotNull(),
                ),
              ),
            )
          : undefined,
      )
      .with((q) =>
        boundToTagId !== undefined && boundToTag !== undefined
          ? q.where((w) =>
              boundToTag
                ? w.workTags.some({ tag_id: boundToTagId })
                : w.workTags.none({ tag_id: boundToTagId }),
            )
          : undefined,
      );
  }

  private applyAdminNativeOrderBy(
    collection: ReturnType<WorksRepository['scopeAdminWorks']>,
    sort: AdminWorkSortKey,
    order: SortOrder,
  ) {
    switch (sort) {
      case 'createdAt':
        return collection.orderBy(
          order === 'asc'
            ? [(w) => w.created_at.asc(), (w) => w.id.desc()]
            : [(w) => w.created_at.desc(), (w) => w.id.desc()],
        );
      case 'updatedAt':
        return collection.orderBy(
          order === 'asc'
            ? [(w) => w.updated_at.asc(), (w) => w.id.desc()]
            : [(w) => w.updated_at.desc(), (w) => w.id.desc()],
        );
      case 'lastChapterPublishedAt':
        return collection.orderBy(
          order === 'asc'
            ? [(w) => w.last_chapter_published_at.asc({ nulls: 'last' }), (w) => w.id.desc()]
            : [(w) => w.last_chapter_published_at.desc({ nulls: 'last' }), (w) => w.id.desc()],
        );
      case 'title':
        return collection.orderBy(
          order === 'asc'
            ? [(w) => w.title.asc(), (w) => w.id.desc()]
            : [(w) => w.title.desc(), (w) => w.id.desc()],
        );
      case 'viewCount':
      case 'chapterViewCount':
      case 'bound':
      default:
        return collection.orderBy((w) => w.id.desc());
    }
  }

  async listForPublic(
    params: PublicWorkListQuery,
  ): Promise<{ items: Array<WorkWithCoverAndTags>; total: number }> {
    const tagMatchMode = params.tagMatchMode ?? 'ALL';
    const tags = params.tags;
    const uniqueTags = tags && tags.length > 0 ? [...new Set(tags)] : undefined;
    let tagIds: Array<number> | undefined;
    if (uniqueTags) {
      const existingTags = await this.db.orm.public.Tag.with(notDeleted)
        .where((t) => t.name.in(uniqueTags))
        .select('id')
        .all();
      if (existingTags.length !== uniqueTags.length) {
        return { items: [], total: 0 };
      }
      tagIds = existingTags.map((tag) => tag.id);
    }

    const skip = (params.page - 1) * params.limit;
    const take = params.limit;
    const parsedSearch = parseWorkSearchQuery(params.key ?? '');
    if (parsedSearch.mode !== 'empty') {
      const [row] = await this.db.query(
        buildPublicWorkSearchPagePlan({
          parsed: parsedSearch,
          contentType: params.contentType,
          lengthType: params.lengthType,
          serialStatus: params.serialStatus,
          tagIds,
          tagMatchMode,
          sortType: params.sortType,
          skip,
          take,
        }),
      );
      const total = row?.total ?? 0;
      const ids = Array.isArray(row?.ids)
        ? row.ids.filter((value): value is number => typeof value === 'number')
        : [];
      if (ids.length === 0) {
        return { items: [], total };
      }
      const items = await this.findPublishedByOrderedIds(ids);
      return { items, total };
    }

    const scoped = this.db.orm.public.Work.where({ status: PublishStatus.Published })
      .with(notDeleted)
      .with(
        optionalFilters({
          content_type: params.contentType,
          length_type: params.lengthType,
          serial_status: params.serialStatus,
        }),
      )
      .with((q) => {
        if (!uniqueTags) return undefined;
        if (tagMatchMode === 'ANY') {
          return q.where((w) =>
            w.workTags.some((wt) =>
              wt.tag.some((t) => and(t.name.in(uniqueTags), t.deleted_at.isNull())),
            ),
          );
        }
        return q.where((w) =>
          and(
            ...uniqueTags.map((tagName) =>
              w.workTags.some((wt) => wt.tag.some({ name: tagName, deleted_at: null })),
            ),
          ),
        );
      });

    const ordered =
      params.sortType === 'UPDATE'
        ? scoped.orderBy([
            (w) => w.last_chapter_published_at.desc({ nulls: 'last' }),
            (w) => w.id.desc(),
          ])
        : scoped.orderBy([(w) => w.published_at.desc({ nulls: 'last' }), (w) => w.id.desc()]);

    const [items, { count: total }] = await Promise.all([
      ordered.with(this.withCoverAndTags).offset(skip).limit(take).all(),
      scoped.aggregate((a) => ({ count: a.count() })),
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
      ? sqlFragment`AND w."content_type" = ${params.contentType}::"ContentType"`
      : EMPTY_SQL;
    const excludeFilter =
      params.excludeId !== undefined ? sqlFragment`AND w."id" <> ${params.excludeId}` : EMPTY_SQL;

    const plan = this.db.raw.sql`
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
        WHERE m."stat_hour" >= ${pgDateParam(windowStart)}
          AND m."stat_hour" < ${pgDateParam(currentHourStart)}
        GROUP BY m."work_id"
      ) stats ON stats."work_id" = w."id"
      ORDER BY COALESCE(stats.chapter_views, 0) DESC,
               COALESCE(stats.chapter_completions, 0) DESC,
               w."last_chapter_published_at" DESC NULLS LAST,
               w."id" DESC
      LIMIT ${params.limit}
    `
      .returnsRow({ id: 'pg/int4@1' })
      .build();

    const rows = await this.db.query(plan);
    if (rows.length === 0) return [];

    return this.findPublishedByOrderedIds(rows.map((row) => row.id));
  }

  async suggestForPublic(key: string): Promise<Array<WorkSuggestionRow>> {
    const parsedSearch = parseWorkSearchQuery(key);
    if (parsedSearch.mode === 'empty') return [];

    const rows = await this.db.query(
      buildPublicWorkSuggestPlan(parsedSearch, PUBLIC_SUGGEST_LIMIT),
    );
    return this.findPublishedSuggestionsByOrderedIds(rows.map((row) => row.id));
  }

  async listLatestPublishedChaptersByWorkIds(
    workIds: Array<number>,
  ): Promise<Map<number, LatestPublishedChapterSummary>> {
    if (workIds.length === 0) return new Map();
    const chapterCols = this.db.sql.public.Chapter.columns;
    const plan = this.db.raw.sql`
      SELECT DISTINCT ON ("work_id")
        "id"::integer AS id,
        "work_id"::integer AS work_id,
        "title",
        "sort_order"::integer AS sort_order,
        COUNT(*) OVER (PARTITION BY "work_id")::integer AS published_count
      FROM "Chapter"
      WHERE "work_id" = ANY(${pgIntArrayParam(workIds)})
        AND "status" = 'Published'
        AND "deleted_at" IS NULL
      ORDER BY "work_id", "sort_order" DESC, "id" DESC
    `
      .returnsRow({
        id: 'pg/int4@1',
        work_id: 'pg/int4@1',
        title: chapterCols.title,
        sort_order: 'pg/int4@1',
        published_count: 'pg/int4@1',
      })
      .build();
    const rows = await this.db.query(plan);
    return new Map(rows.map((row) => [row.work_id, row]));
  }

  async listPublishedChaptersForWork(workId: number): Promise<Array<PublicChapterIndexRow>> {
    return this.db.orm.public.Chapter.where({
      work_id: workId,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .orderBy([(c) => c.sort_order.asc(), (c) => c.id.asc()])
      .select('id', 'title', 'sort_order', 'page_count', 'word_count')
      .all();
  }

  async findFirstPublishedChapterIdsByWorkIds(
    workIds: ReadonlyArray<number>,
  ): Promise<Map<number, number>> {
    const uniqueIds = [...new Set(workIds)];
    if (uniqueIds.length === 0) return new Map();

    const rows = await this.db.orm.public.Chapter.where((c) =>
      and(c.work_id.in(uniqueIds), c.status.eq(PublishStatus.Published)),
    )
      .with(notDeleted)
      .orderBy([(c) => c.work_id.asc(), (c) => c.sort_order.asc(), (c) => c.id.asc()])
      .distinctOn('work_id')
      .select('work_id', 'id')
      .all();
    return new Map(rows.map((row) => [row.work_id, row.id]));
  }

  async listTimelineChapterUpdates(
    start: Date,
    end: Date,
    contentType?: ContentType,
  ): Promise<Array<TimelineChapterUpdateRow>> {
    const contentTypeClause = contentType
      ? sqlFragment`AND w."content_type" = ${contentType}::"ContentType"`
      : EMPTY_SQL;
    const chapterCols = this.db.sql.public.Chapter.columns;
    const plan = this.db.raw.sql`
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
          AND c."published_at" >= ${pgDateParam(start)}
          AND c."published_at" < ${pgDateParam(end)}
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
    `
      .returnsRow({
        site_date: 'pg/text@1',
        work_id: 'pg/int4@1',
        chapter_id: 'pg/int4@1',
        chapter_title: chapterCols.title,
        chapter_sort_order: 'pg/int4@1',
        published_at: 'pg/timestamptz-date@1',
      })
      .build();
    return this.db.query(plan);
  }

  // shortcut: 采用 COUNT + OFFSET 随机抽样，作品过万后可切换为索引范围采样
  async pickRandomPublishedWork(
    excludeWorkIds?: ReadonlyArray<number>,
    contentType?: ContentType,
  ): Promise<WorkWithCoverAndTags | null> {
    const base = this.db.orm.public.Work.where({ status: PublishStatus.Published })
      .with(notDeleted)
      .with(optionalFilters({ content_type: contentType }));
    const uniqueExcludeIds =
      excludeWorkIds && excludeWorkIds.length > 0 ? [...new Set(excludeWorkIds)] : [];

    const pickFromCollection = async (
      collection: typeof base,
    ): Promise<WorkWithCoverAndTags | null> => {
      const { count: total } = await collection.aggregate((a) => ({ count: a.count() }));
      if (total === 0) return null;
      const offset = randomInt(0, total);
      const picked = await collection
        .with(this.withCoverAndTags)
        .orderBy((w) => w.id.asc())
        .offset(offset)
        .first();
      if (picked) return picked;
      return collection
        .with(this.withCoverAndTags)
        .orderBy((w) => w.id.asc())
        .first();
    };

    if (uniqueExcludeIds.length > 0) {
      const filtered = await pickFromCollection(base.where((w) => w.id.notIn(uniqueExcludeIds)));
      if (filtered) return filtered;
    }

    return pickFromCollection(base);
  }

  async summarizeWorkHealth(workIds: Array<number>): Promise<Map<number, WorkHealthCounts>> {
    if (workIds.length === 0) return new Map();
    const chapterHealthPlan = this.db.raw.sql`
      SELECT
        "work_id"::integer AS work_id,
        count(*)::integer AS total_count,
        count(*) FILTER (WHERE "status" = 'Published')::integer AS published_count,
        count(*) FILTER (WHERE "status" = 'Draft' AND "product_id" IS NOT NULL)::integer AS ready_draft_count
      FROM "Chapter"
      WHERE "work_id" = ANY(${pgIntArrayParam(workIds)})
        AND "deleted_at" IS NULL
      GROUP BY "work_id"
    `
      .returnsRow({
        work_id: 'pg/int4@1',
        total_count: 'pg/int4@1',
        published_count: 'pg/int4@1',
        ready_draft_count: 'pg/int4@1',
      })
      .build();

    const [chapterRows, classificationGroups] = await Promise.all([
      this.db.query(chapterHealthPlan),
      this.db.orm.public.ReaderClassificationSubmission.where((s) => s.work_id.in(workIds))
        .groupBy('work_id')
        .aggregate((agg) => ({ count: agg.count() })),
    ]);

    const chapterMap = new Map(chapterRows.map((row) => [row.work_id, row]));
    const classificationMap = new Map(
      classificationGroups.map((group) => [group.work_id, group.count]),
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
    const candidates = await this.scopeAdminWorks(params).select('id').all();
    return candidates.map((item) => item.id);
  }

  async findByOrderedIds(orderedIds: Array<number>): Promise<Array<WorkWithCoverAndTags>> {
    if (orderedIds.length === 0) return [];
    const items = await this.db.orm.public.Work.where((w) => w.id.in(orderedIds))
      .with(this.withCoverAndTags)
      .all();
    return sortByOrderedIds(items, orderedIds);
  }

  async findPublishedByOrderedIds(orderedIds: Array<number>): Promise<Array<WorkWithCoverAndTags>> {
    if (orderedIds.length === 0) return [];
    const items = await this.db.orm.public.Work.where({ status: PublishStatus.Published })
      .with(notDeleted)
      .where((w) => w.id.in(orderedIds))
      .with(this.withCoverAndTags)
      .all();
    return sortByOrderedIds(items, orderedIds);
  }

  async findPublishedSuggestionsByOrderedIds(
    orderedIds: Array<number>,
  ): Promise<Array<WorkSuggestionRow>> {
    if (orderedIds.length === 0) return [];
    const items = await this.db.orm.public.Work.where({ status: PublishStatus.Published })
      .with(notDeleted)
      .where((w) => w.id.in(orderedIds))
      .with(this.withSuggestion)
      .all();
    return sortByOrderedIds(items, orderedIds);
  }

  async listForAdmin(
    params: AdminWorkListQuery,
  ): Promise<{ items: Array<WorkWithCoverAndTags>; total: number }> {
    const scoped = this.scopeAdminWorks(params);
    const skip = (params.page - 1) * params.limit;
    const take = params.limit;
    const sort: AdminWorkSortKey = params.sort ?? 'createdAt';
    const order: SortOrder = params.order ?? 'desc';

    if (sort === 'bound' && params.boundToTagId !== undefined) {
      return this.listForAdminOrderByBinding({
        scoped,
        tagId: params.boundToTagId,
        order,
        skip,
        take,
      });
    }

    const ordered = this.applyAdminNativeOrderBy(scoped, sort, order);
    const [{ count: total }, items] = await Promise.all([
      scoped.aggregate((a) => ({ count: a.count() })),
      ordered.with(this.withCoverAndTags).offset(skip).limit(take).all(),
    ]);
    return { total, items };
  }

  private async listForAdminOrderByBinding(params: {
    scoped: ReturnType<WorksRepository['scopeAdminWorks']>;
    tagId: number;
    order: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ items: Array<WorkWithCoverAndTags>; total: number }> {
    const bound = params.scoped.where((w) => w.workTags.some({ tag_id: params.tagId }));
    const unbound = params.scoped.where((w) => w.workTags.none({ tag_id: params.tagId }));
    const [{ count: boundTotal }, { count: unboundTotal }] = await Promise.all([
      bound.aggregate((a) => ({ count: a.count() })),
      unbound.aggregate((a) => ({ count: a.count() })),
    ]);

    const groups =
      params.order === 'asc'
        ? [
            { collection: bound, total: boundTotal },
            { collection: unbound, total: unboundTotal },
          ]
        : [
            { collection: unbound, total: unboundTotal },
            { collection: bound, total: boundTotal },
          ];

    const segments: Array<{
      collection: ReturnType<WorksRepository['scopeAdminWorks']>;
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
      segments.push({ collection: group.collection, skip: offset, take: size });
      offset = 0;
      remaining -= size;
    }

    const pages = await Promise.all(
      segments.map((segment) =>
        segment.collection
          .with(this.withCoverAndTags)
          .orderBy((w) => w.id.desc())
          .offset(segment.skip)
          .limit(segment.take)
          .all(),
      ),
    );
    return { total: boundTotal + unboundTotal, items: pages.flat() };
  }
}
