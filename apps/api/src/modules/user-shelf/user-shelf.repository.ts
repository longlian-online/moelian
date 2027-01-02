import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { ContentType } from '@moelian/contracts/common';
import { PublishStatus } from '@moelian/contracts/common';
import type { UserShelfListQuery } from '@moelian/contracts/user';
import { UserShelfSort } from '@moelian/contracts/user';
import type { CollectionRowOf, DbClient, Models, ResultType, Shape } from '@moelian/db';
import { and, pgIntArrayParam } from '@moelian/db';

export const buildPublishedWorkFilter = (contentType?: ContentType) =>
  contentType !== undefined
    ? {
        deleted_at: null,
        status: PublishStatus.Published,
        content_type: contentType,
      }
    : {
        deleted_at: null,
        status: PublishStatus.Published,
      };

export type HistoryProgressRow = CollectionRowOf<
  ReturnType<UserShelfRepository['withHistoryProgress']>
>;

type RawHistoryPageRow = CollectionRowOf<ReturnType<UserShelfRepository['withHistoryPage']>>;

export type HistoryPageRow = Omit<RawHistoryPageRow, 'work'> & {
  work: NonNullable<RawHistoryPageRow['work']>;
};

const buildShelfListPlan = (db: DbClient, userId: number, query: UserShelfListQuery) => {
  const offset = (query.page - 1) * query.limit;
  const filtered = db.sql.public.Work.as('w')
    .innerJoin(db.sql.public.UserShelfItem.as('s'), (f, fns) => fns.eq(f.s.work_id, f.w.id))
    .outerLeftJoin(db.sql.public.Resource.as('r'), (f, fns) => fns.eq(f.r.id, f.w.cover_id))
    .outerLeftJoin(db.sql.public.UserReadingHistory.as('h'), (f, fns) =>
      fns.and(fns.eq(f.h.user_id, f.s.user_id), fns.eq(f.h.work_id, f.s.work_id)),
    )
    .select((f) => ({
      work_id: f.w.id,
      title: f.w.title,
      author: f.w.author,
      content_type: f.w.content_type,
      serial_status: f.w.serial_status,
      cover_key: f.r.key,
      last_chapter_published_at: f.w.last_chapter_published_at,
      saved_at: f.s.saved_at,
      history_chapter_id: f.h.chapter_id,
      manga_page_index: f.h.manga_page_index,
      manga_total_pages: f.h.manga_total_pages,
      novel_percentage: f.h.novel_percentage,
      novel_anchor_index: f.h.novel_anchor_index,
      novel_offset_ratio: f.h.novel_offset_ratio,
      last_read_at: f.h.last_read_at,
    }))
    .where((f, fns) => {
      const base = fns.and(
        fns.eq(f.s.user_id, userId),
        fns.eq(f.w.deleted_at, null),
        fns.eq(f.w.status, PublishStatus.Published),
      );
      return query.contentType !== undefined
        ? fns.and(base, fns.eq(f.w.content_type, query.contentType))
        : base;
    });

  const primaryOrdered =
    query.sort === UserShelfSort.LAST_READ
      ? filtered.orderBy((f) => f.h.last_read_at, { direction: 'desc', nulls: 'last' })
      : query.sort === UserShelfSort.UPDATED
        ? filtered.orderBy((f) => f.w.last_chapter_published_at, {
            direction: 'desc',
            nulls: 'last',
          })
        : filtered;

  return primaryOrdered
    .orderBy((f) => f.s.saved_at, { direction: 'desc' })
    .orderBy((f) => f.s.work_id, { direction: 'desc' })
    .limit(query.limit)
    .offset(offset)
    .build();
};

export type ShelfListSqlRow = ResultType<ReturnType<typeof buildShelfListPlan>>;

export type PublishedChapterMeta = Shape<
  Models.public_Chapter,
  { '+': 'id' | 'work_id' | 'title' | 'page_count' }
> & {
  chapter_index: number;
  work_content_type: Models.public_Work['content_type'];
};

export interface WorkChapterLookupResult {
  publishedCountByWorkId: Map<number, number>;
  chapterMetaById: Map<number, PublishedChapterMeta>;
}

export interface WorkChapterLookupItem {
  workId: number;
  chapterId: number | null;
}

@Injectable()
export class UserShelfRepository {
  readonly withHistoryProgress;
  readonly withHistoryPage;

  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {
    this.withHistoryProgress = this.db.orm.public.UserReadingHistory.fragment((h) =>
      h.select(
        'work_id',
        'chapter_id',
        'manga_page_index',
        'manga_total_pages',
        'novel_percentage',
        'novel_anchor_index',
        'novel_offset_ratio',
        'last_read_at',
      ),
    );
    this.withHistoryPage = this.db.orm.public.UserReadingHistory.fragment((h) =>
      h
        .with(this.withHistoryProgress)
        .include('work', (work) =>
          work
            .select(
              'id',
              'title',
              'author',
              'content_type',
              'serial_status',
              'last_chapter_published_at',
            )
            .include('cover', (cover) => cover.select('key')),
        ),
    );
  }

  async lookupWorkChapterMeta(
    items: Array<WorkChapterLookupItem>,
  ): Promise<WorkChapterLookupResult> {
    const uniqueWorkIds = [...new Set(items.map((item) => item.workId))];
    if (uniqueWorkIds.length === 0) {
      return {
        publishedCountByWorkId: new Map(),
        chapterMetaById: new Map(),
      };
    }

    const targetWorkIds: Array<number> = [];
    const targetChapterIds: Array<number> = [];
    for (const item of items) {
      if (item.chapterId !== null) {
        targetWorkIds.push(item.workId);
        targetChapterIds.push(item.chapterId);
      }
    }

    // 单次窗口扫描同时计算各作品已发布章数与目标章节目录序号，避免重复扫 Chapter 表。
    const chapterCols = this.db.sql.public.Chapter.columns;
    const workCols = this.db.sql.public.Work.columns;
    const lookupPlan = this.db.raw.sql`
      WITH targets AS (
        SELECT DISTINCT work_id, chapter_id
        FROM unnest(${pgIntArrayParam(targetWorkIds)}, ${pgIntArrayParam(targetChapterIds)}) AS t(work_id, chapter_id)
      ),
      ranked AS (
        SELECT
          c."id",
          c."work_id",
          c."title",
          c."page_count",
          w."content_type" AS work_content_type,
          ROW_NUMBER() OVER (PARTITION BY c."work_id" ORDER BY c."sort_order" ASC, c."id" ASC)::integer AS chapter_index,
          COUNT(*) OVER (PARTITION BY c."work_id")::integer AS published_count
        FROM "Chapter" c
        INNER JOIN "Work" w ON w."id" = c."work_id"
        WHERE c."work_id" = ANY(${pgIntArrayParam(uniqueWorkIds)})
          AND c."deleted_at" IS NULL
          AND c."status" = ${PublishStatus.Published}::"PublishStatus"
          AND w."deleted_at" IS NULL
          AND w."status" = ${PublishStatus.Published}::"PublishStatus"
      )
      SELECT
        r."id",
        r."work_id",
        r."title",
        r."page_count",
        r.work_content_type,
        r.chapter_index,
        r.published_count,
        (t.chapter_id IS NOT NULL) AS is_target
      FROM ranked r
      LEFT JOIN targets t
        ON t.work_id = r."work_id"
        AND t.chapter_id = r."id"
      WHERE t.chapter_id IS NOT NULL OR r.chapter_index = 1
    `
      .returnsRow({
        id: chapterCols.id,
        work_id: chapterCols.work_id,
        title: chapterCols.title,
        page_count: chapterCols.page_count,
        work_content_type: workCols.content_type,
        chapter_index: 'pg/int4@1',
        published_count: 'pg/int4@1',
        is_target: 'pg/bool@1',
      })
      .build();
    const rows = await this.db.query(lookupPlan);

    const publishedCountByWorkId = new Map<number, number>();
    const chapterMetaById = new Map<number, PublishedChapterMeta>();
    for (const row of rows) {
      publishedCountByWorkId.set(row.work_id, row.published_count);
      if (row.is_target) {
        chapterMetaById.set(row.id, {
          id: row.id,
          work_id: row.work_id,
          title: row.title,
          page_count: row.page_count,
          chapter_index: row.chapter_index,
          work_content_type: row.work_content_type,
        });
      }
    }

    return {
      publishedCountByWorkId,
      chapterMetaById,
    };
  }

  async findPublishedChapterMeta(
    workId: number,
    chapterId: number,
  ): Promise<PublishedChapterMeta | null> {
    const { chapterMetaById } = await this.lookupWorkChapterMeta([{ workId, chapterId }]);
    return chapterMetaById.get(chapterId) ?? null;
  }

  async findShelfPage(
    userId: number,
    query: UserShelfListQuery,
  ): Promise<{ rows: Array<ShelfListSqlRow>; total: number }> {
    const workFilter = buildPublishedWorkFilter(query.contentType);

    const [{ count }, rows] = await Promise.all([
      this.db.orm.public.UserShelfItem.where((s) =>
        and(s.user_id.eq(userId), s.work.some(workFilter)),
      ).aggregate((a) => ({ count: a.count() })),
      this.db.query(buildShelfListPlan(this.db, userId, query)),
    ]);

    return {
      rows,
      total: count,
    };
  }
}
