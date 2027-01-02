import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { PublishStatus } from '@moelian/contracts/common';
import type { UserShelfListQuery } from '@moelian/contracts/user';
import { UserShelfSort } from '@moelian/contracts/user';
import type { DbClient, Models, Shape, SqlFragment } from '@moelian/db';
import { EMPTY_SQL, pgIntArrayParam, sqlFragment } from '@moelian/db';

export const PUBLISHED_WORK_FIELDS = ['id', 'content_type'] as const;

export const HISTORY_PROGRESS_FIELDS = [
  'chapter_id',
  'manga_page_index',
  'manga_total_pages',
  'novel_percentage',
  'novel_anchor_index',
  'novel_offset_ratio',
  'last_read_at',
] as const;

export type HistoryProgressRow = Shape<
  Models.public_UserReadingHistory,
  { '+': (typeof HISTORY_PROGRESS_FIELDS)[number] }
>;

export type HistoryPageRow = Shape<
  Models.public_UserReadingHistory,
  {
    '+': 'work_id' | (typeof HISTORY_PROGRESS_FIELDS)[number];
    work: {
      '+':
        | 'id'
        | 'title'
        | 'author'
        | 'content_type'
        | 'serial_status'
        | 'last_chapter_published_at';
      cover: { '+': 'key' };
    };
  }
>;

export type ShelfListSqlRow = Shape<
  Models.public_Work,
  { '+': 'title' | 'author' | 'content_type' | 'serial_status' | 'last_chapter_published_at' }
> &
  Shape<Models.public_UserShelfItem, { '+': 'work_id' | 'saved_at' }> &
  Shape<
    Models.public_UserReadingHistory,
    {
      '+':
        | 'manga_page_index'
        | 'manga_total_pages'
        | 'novel_percentage'
        | 'novel_anchor_index'
        | 'novel_offset_ratio';
    }
  > & {
    cover_key: string | null;
    history_chapter_id: Models.public_UserReadingHistory['chapter_id'];
    last_read_at: Models.public_UserReadingHistory['last_read_at'] | null;
  };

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

const SHELF_ORDER_BY_SQL: Record<UserShelfSort, SqlFragment> = {
  [UserShelfSort.SAVED_AT]: sqlFragment`ORDER BY s."saved_at" DESC, s."work_id" DESC`,
  [UserShelfSort.LAST_READ]: sqlFragment`ORDER BY h."last_read_at" DESC NULLS LAST, s."saved_at" DESC, s."work_id" DESC`,
  [UserShelfSort.UPDATED]: sqlFragment`ORDER BY w."last_chapter_published_at" DESC NULLS LAST, s."saved_at" DESC, s."work_id" DESC`,
};

@Injectable()
export class UserShelfRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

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
    const offset = (query.page - 1) * query.limit;
    const contentTypeClause = query.contentType
      ? sqlFragment`AND w."content_type" = ${query.contentType}::"ContentType"`
      : EMPTY_SQL;
    const orderByClause = SHELF_ORDER_BY_SQL[query.sort];
    const workCols = this.db.sql.public.Work.columns;
    const shelfCols = this.db.sql.public.UserShelfItem.columns;
    const historyCols = this.db.sql.public.UserReadingHistory.columns;

    const countPlan = this.db.raw.sql`
      SELECT COUNT(*)::integer AS total
      FROM "UserShelfItem" s
      INNER JOIN "Work" w ON w."id" = s."work_id"
      WHERE s."user_id" = ${userId}
        AND w."deleted_at" IS NULL
        AND w."status" = ${PublishStatus.Published}::"PublishStatus"
        ${contentTypeClause}
    `
      .returnsRow({ total: 'pg/int4@1' })
      .build();

    const listPlan = this.db.raw.sql`
      SELECT
        w."id" AS work_id,
        w."title",
        w."author",
        w."content_type",
        w."serial_status",
        r."key" AS cover_key,
        w."last_chapter_published_at",
        s."saved_at",
        h."chapter_id" AS history_chapter_id,
        h."manga_page_index",
        h."manga_total_pages",
        h."novel_percentage",
        h."novel_anchor_index",
        h."novel_offset_ratio",
        h."last_read_at"
      FROM "UserShelfItem" s
      INNER JOIN "Work" w ON w."id" = s."work_id"
      LEFT JOIN "Resource" r ON r."id" = w."cover_id"
      LEFT JOIN "UserReadingHistory" h
        ON h."user_id" = s."user_id"
        AND h."work_id" = s."work_id"
      WHERE s."user_id" = ${userId}
        AND w."deleted_at" IS NULL
        AND w."status" = ${PublishStatus.Published}::"PublishStatus"
        ${contentTypeClause}
      ${orderByClause}
      LIMIT ${query.limit}
      OFFSET ${offset}
    `
      .returnsRow({
        work_id: workCols.id,
        title: workCols.title,
        author: workCols.author,
        content_type: workCols.content_type,
        serial_status: workCols.serial_status,
        cover_key: { codecId: 'pg/text@1', nullable: true },
        last_chapter_published_at: workCols.last_chapter_published_at,
        saved_at: shelfCols.saved_at,
        history_chapter_id: { codecId: 'pg/int4@1', nullable: true },
        manga_page_index: historyCols.manga_page_index,
        manga_total_pages: historyCols.manga_total_pages,
        novel_percentage: historyCols.novel_percentage,
        novel_anchor_index: historyCols.novel_anchor_index,
        novel_offset_ratio: historyCols.novel_offset_ratio,
        last_read_at: { codecId: 'pg/timestamptz-date@1', nullable: true },
      })
      .build();

    const [countRows, rows] = await Promise.all([
      this.db.query(countPlan),
      this.db.query(listPlan),
    ]);

    return {
      rows,
      total: countRows[0]?.total ?? 0,
    };
  }
}
