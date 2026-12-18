import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { UserShelfListQuery } from '@moelian/contracts/user';
import { UserShelfSort } from '@moelian/contracts/user';
import type { Chapter, DbClient, UserReadingHistory, UserShelfItem, Work } from '@moelian/db';
import { Prisma, PublishStatus } from '@moelian/db';

export const PUBLISHED_WORK_SELECT = {
  id: true,
  content_type: true,
} satisfies Prisma.WorkSelect;

export const HISTORY_PROGRESS_SELECT = {
  chapter_id: true,
  manga_page_index: true,
  manga_total_pages: true,
  novel_percentage: true,
  novel_anchor_index: true,
  novel_offset_ratio: true,
  last_read_at: true,
} satisfies Prisma.UserReadingHistorySelect;

export type HistoryProgressRow = Prisma.UserReadingHistoryGetPayload<{
  select: typeof HISTORY_PROGRESS_SELECT;
}>;

export const HISTORY_PAGE_SELECT = {
  work_id: true,
  ...HISTORY_PROGRESS_SELECT,
  work: {
    select: {
      id: true,
      title: true,
      author: true,
      content_type: true,
      serial_status: true,
      last_chapter_published_at: true,
      cover: {
        select: {
          key: true,
        },
      },
    },
  },
} satisfies Prisma.UserReadingHistorySelect;

export type HistoryPageRow = Prisma.UserReadingHistoryGetPayload<{
  select: typeof HISTORY_PAGE_SELECT;
}>;

export type ShelfListSqlRow = Pick<
  Work,
  'title' | 'author' | 'content_type' | 'serial_status' | 'last_chapter_published_at'
> &
  Pick<UserShelfItem, 'work_id' | 'saved_at'> &
  Pick<
    UserReadingHistory,
    | 'manga_page_index'
    | 'manga_total_pages'
    | 'novel_percentage'
    | 'novel_anchor_index'
    | 'novel_offset_ratio'
  > & {
    cover_key: string | null;
    history_chapter_id: UserReadingHistory['chapter_id'];
    last_read_at: UserReadingHistory['last_read_at'] | null;
  };

export type PublishedChapterMeta = Pick<Chapter, 'id' | 'work_id' | 'title' | 'page_count'> & {
  chapter_index: number;
  work_content_type: Work['content_type'];
};

export interface WorkChapterLookupResult {
  publishedCountByWorkId: Map<number, number>;
  chapterMetaById: Map<number, PublishedChapterMeta>;
}

export interface WorkChapterLookupItem {
  workId: number;
  chapterId: number | null;
}

interface CountSqlRow {
  total: number;
}

interface ChapterLookupSqlRow extends PublishedChapterMeta {
  published_count: number;
  is_target: boolean;
}

const SHELF_ORDER_BY_SQL: Record<UserShelfSort, Prisma.Sql> = {
  [UserShelfSort.SAVED_AT]: Prisma.sql`ORDER BY s."saved_at" DESC, s."work_id" DESC`,
  [UserShelfSort.LAST_READ]: Prisma.sql`ORDER BY h."last_read_at" DESC NULLS LAST, s."saved_at" DESC, s."work_id" DESC`,
  [UserShelfSort.UPDATED]: Prisma.sql`ORDER BY w."last_chapter_published_at" DESC NULLS LAST, s."saved_at" DESC, s."work_id" DESC`,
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
    const rows = await this.db.$queryRaw<Array<ChapterLookupSqlRow>>(Prisma.sql`
      WITH targets AS (
        SELECT DISTINCT work_id, chapter_id
        FROM unnest(${targetWorkIds}::integer[], ${targetChapterIds}::integer[]) AS t(work_id, chapter_id)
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
        WHERE c."work_id" = ANY(${uniqueWorkIds}::integer[])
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
    `);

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
      ? Prisma.sql`AND w."content_type" = ${query.contentType}::"ContentType"`
      : Prisma.empty;
    const orderByClause = SHELF_ORDER_BY_SQL[query.sort];

    const [countRows, rows] = await Promise.all([
      this.db.$queryRaw<Array<CountSqlRow>>(Prisma.sql`
        SELECT COUNT(*)::integer AS total
        FROM "UserShelfItem" s
        INNER JOIN "Work" w ON w."id" = s."work_id"
        WHERE s."user_id" = ${userId}
          AND w."deleted_at" IS NULL
          AND w."status" = ${PublishStatus.Published}::"PublishStatus"
          ${contentTypeClause}
      `),
      this.db.$queryRaw<Array<ShelfListSqlRow>>(Prisma.sql`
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
      `),
    ]);

    return {
      rows,
      total: countRows[0]?.total ?? 0,
    };
  }
}
