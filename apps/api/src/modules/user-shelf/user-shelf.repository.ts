import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { UserHistoryListQuery, UserShelfListQuery } from '@moelian/contracts/user';
import type { ContentType, DbClient, SerialStatus } from '@moelian/db';
import { Prisma, PublishStatus } from '@moelian/db';

const PUBLISHED_WORK_SELECT = {
  id: true,
  content_type: true,
} satisfies Prisma.WorkSelect;

export type PublishedWorkRow = Prisma.WorkGetPayload<{
  select: typeof PUBLISHED_WORK_SELECT;
}>;

const PUBLISHED_CHAPTER_SELECT = {
  id: true,
  work_id: true,
  title: true,
  page_count: true,
  work: {
    select: {
      content_type: true,
    },
  },
} satisfies Prisma.ChapterSelect;

export type PublishedChapterRow = Prisma.ChapterGetPayload<{
  select: typeof PUBLISHED_CHAPTER_SELECT;
}>;

const HISTORY_PROGRESS_SELECT = {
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

const HISTORY_PAGE_SELECT = {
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

export interface ShelfListSqlRow {
  work_id: number;
  title: string;
  author: string;
  content_type: ContentType;
  serial_status: SerialStatus;
  cover_key: string | null;
  last_chapter_published_at: Date | null;
  saved_at: Date;
  history_chapter_id: number | null;
  manga_page_index: number | null;
  manga_total_pages: number | null;
  novel_percentage: number | null;
  novel_anchor_index: number | null;
  novel_offset_ratio: number | null;
  last_read_at: Date | null;
}

export interface PublishedChapterMeta {
  id: number;
  work_id: number;
  title: string;
  page_count: number | null;
  chapter_index: number;
}

export interface WorkChapterLookupResult {
  publishedCountByWorkId: Map<number, number>;
  chapterMetaById: Map<number, PublishedChapterMeta>;
}

export interface ChapterLookupTarget {
  workId: number;
  chapterId: number;
}

export interface UpsertHistoryInput {
  userId: number;
  workId: number;
  chapterId: number;
  mangaPageIndex: number | null;
  mangaTotalPages: number | null;
  novelPercentage: number | null;
  novelAnchorIndex: number | null;
  novelOffsetRatio: number | null;
  lastReadAt: Date;
}

interface CountSqlRow {
  total: number;
}

interface ChapterCountSqlRow {
  work_id: number;
  published_count: number;
}

interface SavedAtSqlRow {
  saved_at: Date;
}

interface WorkIdSqlRow {
  work_id: number;
}

@Injectable()
export class UserShelfRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async findPublishedWork(workId: number): Promise<PublishedWorkRow | null> {
    return this.db.work.findFirst({
      where: {
        id: workId,
        deleted_at: null,
        status: PublishStatus.Published,
      },
      select: PUBLISHED_WORK_SELECT,
    });
  }

  async findPublishedWorkIds(workIds: Array<number>): Promise<Set<number>> {
    if (workIds.length === 0) return new Set();
    const rows = await this.db.work.findMany({
      where: {
        id: { in: workIds },
        deleted_at: null,
        status: PublishStatus.Published,
      },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async findPublishedChapterForWork(
    workId: number,
    chapterId: number,
  ): Promise<PublishedChapterRow | null> {
    return this.db.chapter.findFirst({
      where: {
        id: chapterId,
        work_id: workId,
        deleted_at: null,
        status: PublishStatus.Published,
        work: {
          deleted_at: null,
          status: PublishStatus.Published,
        },
      },
      select: PUBLISHED_CHAPTER_SELECT,
    });
  }

  async findPublishedChaptersByIds(
    chapterIds: Array<number>,
  ): Promise<Map<number, PublishedChapterRow>> {
    if (chapterIds.length === 0) return new Map();
    const rows = await this.db.chapter.findMany({
      where: {
        id: { in: chapterIds },
        deleted_at: null,
        status: PublishStatus.Published,
        work: {
          deleted_at: null,
          status: PublishStatus.Published,
        },
      },
      select: PUBLISHED_CHAPTER_SELECT,
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  async findPublishedChapterMeta(
    workId: number,
    chapterId: number,
  ): Promise<PublishedChapterMeta | null> {
    const rows = await this.db.$queryRaw<Array<PublishedChapterMeta>>(Prisma.sql`
      SELECT
        c."id",
        c."work_id",
        c."title",
        c."page_count",
        (
          SELECT COUNT(*)::integer
          FROM "Chapter" prev
          WHERE prev."work_id" = c."work_id"
            AND prev."deleted_at" IS NULL
            AND prev."status" = 'Published'
            AND (
              prev."sort_order" < c."sort_order"
              OR (prev."sort_order" = c."sort_order" AND prev."id" <= c."id")
            )
        ) AS chapter_index
      FROM "Chapter" c
      WHERE c."id" = ${chapterId}
        AND c."work_id" = ${workId}
        AND c."deleted_at" IS NULL
        AND c."status" = 'Published'
    `);
    return rows[0] ?? null;
  }

  async lookupWorkChapterMeta(
    workIds: Array<number>,
    chapterTargets: Array<ChapterLookupTarget>,
  ): Promise<WorkChapterLookupResult> {
    const uniqueWorkIds = [...new Set(workIds)];
    if (uniqueWorkIds.length === 0) {
      return {
        publishedCountByWorkId: new Map(),
        chapterMetaById: new Map(),
      };
    }

    const chapterWorkIds = [...new Set(chapterTargets.map((item) => item.workId))];
    const chapterIds = [...new Set(chapterTargets.map((item) => item.chapterId))];

    const [countRows, chapterRows] = await Promise.all([
      this.db.$queryRaw<Array<ChapterCountSqlRow>>(Prisma.sql`
        SELECT
          "work_id",
          COUNT(*)::integer AS published_count
        FROM "Chapter"
        WHERE "work_id" = ANY(${uniqueWorkIds}::integer[])
          AND "deleted_at" IS NULL
          AND "status" = 'Published'
        GROUP BY "work_id"
      `),
      chapterIds.length > 0
        ? this.db.$queryRaw<Array<PublishedChapterMeta>>(Prisma.sql`
            WITH ranked AS (
              SELECT
                "id",
                "work_id",
                "title",
                "page_count",
                ROW_NUMBER() OVER (PARTITION BY "work_id" ORDER BY "sort_order" ASC, "id" ASC)::integer AS chapter_index
              FROM "Chapter"
              WHERE "work_id" = ANY(${chapterWorkIds}::integer[])
                AND "deleted_at" IS NULL
                AND "status" = 'Published'
            )
            SELECT "id", "work_id", "title", "page_count", chapter_index
            FROM ranked
            WHERE "id" = ANY(${chapterIds}::integer[])
          `)
        : Promise.resolve([]),
    ]);

    return {
      publishedCountByWorkId: new Map(countRows.map((row) => [row.work_id, row.published_count])),
      chapterMetaById: new Map(chapterRows.map((row) => [row.id, row])),
    };
  }

  async findShelfPage(
    userId: number,
    query: UserShelfListQuery,
  ): Promise<{ rows: Array<ShelfListSqlRow>; total: number }> {
    const offset = (query.page - 1) * query.limit;
    const contentTypeClause = query.contentType
      ? Prisma.sql`AND w."content_type" = ${query.contentType}::"ContentType"`
      : Prisma.empty;
    let orderByClause = Prisma.sql`ORDER BY s."saved_at" DESC, s."work_id" DESC`;
    if (query.sort === 'LAST_READ') {
      orderByClause = Prisma.sql`ORDER BY h."last_read_at" DESC NULLS LAST, s."saved_at" DESC, s."work_id" DESC`;
    } else if (query.sort === 'UPDATED') {
      orderByClause = Prisma.sql`ORDER BY w."last_chapter_published_at" DESC NULLS LAST, s."saved_at" DESC, s."work_id" DESC`;
    }

    const [countRows, rows] = await Promise.all([
      this.db.$queryRaw<Array<CountSqlRow>>(Prisma.sql`
        SELECT COUNT(*)::integer AS total
        FROM "UserShelfItem" s
        INNER JOIN "Work" w ON w."id" = s."work_id"
        WHERE s."user_id" = ${userId}
          AND w."deleted_at" IS NULL
          AND w."status" = 'Published'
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
          AND w."status" = 'Published'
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

  async findHistoryPage(
    userId: number,
    query: UserHistoryListQuery,
  ): Promise<{ rows: Array<HistoryPageRow>; total: number }> {
    const where: Prisma.UserReadingHistoryWhereInput = {
      user_id: userId,
      work: {
        deleted_at: null,
        status: PublishStatus.Published,
        content_type: query.contentType,
      },
    };
    const skip = (query.page - 1) * query.limit;

    const [total, rows] = await Promise.all([
      this.db.userReadingHistory.count({ where }),
      this.db.userReadingHistory.findMany({
        where,
        select: HISTORY_PAGE_SELECT,
        orderBy: [{ last_read_at: 'desc' }, { work_id: 'desc' }],
        skip,
        take: query.limit,
      }),
    ]);

    return { rows, total };
  }

  async upsertShelfItem(userId: number, workId: number): Promise<Date> {
    const rows = await this.db.$queryRaw<Array<SavedAtSqlRow>>(Prisma.sql`
      WITH inserted AS (
        INSERT INTO "UserShelfItem" ("user_id", "work_id")
        VALUES (${userId}, ${workId})
        ON CONFLICT ("user_id", "work_id") DO NOTHING
        RETURNING "saved_at"
      )
      SELECT "saved_at" FROM inserted
      UNION ALL
      SELECT "saved_at"
      FROM "UserShelfItem"
      WHERE "user_id" = ${userId} AND "work_id" = ${workId}
      LIMIT 1
    `);
    const savedAt = rows[0]?.saved_at;
    if (!savedAt) {
      throw new Error(`Failed to upsert shelf item (${userId}, ${workId})`);
    }
    return savedAt;
  }

  async deleteShelfItems(userId: number, workIds: Array<number>): Promise<number> {
    if (workIds.length === 0) return 0;
    const result = await this.db.userShelfItem.deleteMany({
      where: {
        user_id: userId,
        work_id: { in: workIds },
      },
    });
    return result.count;
  }

  async findWorkState(
    userId: number,
    workId: number,
  ): Promise<{
    shelfItem: { saved_at: Date } | null;
    history: HistoryProgressRow | null;
  }> {
    const [shelfItem, history] = await Promise.all([
      this.db.userShelfItem.findUnique({
        where: { user_id_work_id: { user_id: userId, work_id: workId } },
        select: { saved_at: true },
      }),
      this.db.userReadingHistory.findUnique({
        where: { user_id_work_id: { user_id: userId, work_id: workId } },
        select: HISTORY_PROGRESS_SELECT,
      }),
    ]);

    return { shelfItem, history };
  }

  async upsertReadingHistory(input: UpsertHistoryInput): Promise<HistoryProgressRow> {
    // 裸 SQL 插入需显式维护 updated_at（Prisma @updatedAt 不生成列默认值）。
    const rows = await this.db.$queryRaw<Array<HistoryProgressRow>>(Prisma.sql`
      WITH saved AS (
        INSERT INTO "UserReadingHistory" (
          "user_id",
          "work_id",
          "chapter_id",
          "manga_page_index",
          "manga_total_pages",
          "novel_percentage",
          "novel_anchor_index",
          "novel_offset_ratio",
          "last_read_at",
          "updated_at"
        )
        VALUES (
          ${input.userId},
          ${input.workId},
          ${input.chapterId},
          ${input.mangaPageIndex},
          ${input.mangaTotalPages},
          ${input.novelPercentage},
          ${input.novelAnchorIndex},
          ${input.novelOffsetRatio},
          ${input.lastReadAt},
          CURRENT_TIMESTAMP
        )
        ON CONFLICT ("user_id", "work_id") DO UPDATE SET
          "chapter_id" = EXCLUDED."chapter_id",
          "manga_page_index" = EXCLUDED."manga_page_index",
          "manga_total_pages" = EXCLUDED."manga_total_pages",
          "novel_percentage" = EXCLUDED."novel_percentage",
          "novel_anchor_index" = EXCLUDED."novel_anchor_index",
          "novel_offset_ratio" = EXCLUDED."novel_offset_ratio",
          "last_read_at" = EXCLUDED."last_read_at",
          "updated_at" = CURRENT_TIMESTAMP
        WHERE EXCLUDED."last_read_at" >= "UserReadingHistory"."last_read_at"
        RETURNING
          "chapter_id",
          "manga_page_index",
          "manga_total_pages",
          "novel_percentage",
          "novel_anchor_index",
          "novel_offset_ratio",
          "last_read_at"
      )
      SELECT
        "chapter_id",
        "manga_page_index",
        "manga_total_pages",
        "novel_percentage",
        "novel_anchor_index",
        "novel_offset_ratio",
        "last_read_at"
      FROM saved
      UNION ALL
      SELECT
        "chapter_id",
        "manga_page_index",
        "manga_total_pages",
        "novel_percentage",
        "novel_anchor_index",
        "novel_offset_ratio",
        "last_read_at"
      FROM "UserReadingHistory"
      WHERE "user_id" = ${input.userId} AND "work_id" = ${input.workId}
      LIMIT 1
    `);
    const row = rows[0];
    if (!row) {
      throw new Error(`Failed to upsert reading history (${input.userId}, ${input.workId})`);
    }
    return row;
  }

  async deleteHistoryItems(userId: number, workIds: Array<number>): Promise<number> {
    if (workIds.length === 0) return 0;
    const result = await this.db.userReadingHistory.deleteMany({
      where: {
        user_id: userId,
        work_id: { in: workIds },
      },
    });
    return result.count;
  }

  async mergeLocalInTx(
    userId: number,
    shelfWorkIds: Array<number>,
    histories: Array<UpsertHistoryInput>,
  ): Promise<{ mergedShelfCount: number; mergedHistoryCount: number }> {
    return this.db.$transaction(async (tx) => {
      let mergedShelfCount = 0;
      if (shelfWorkIds.length > 0) {
        const insertedShelf = await tx.$queryRaw<Array<WorkIdSqlRow>>(Prisma.sql`
          INSERT INTO "UserShelfItem" ("user_id", "work_id")
          SELECT ${userId}, work_id
          FROM unnest(${shelfWorkIds}::integer[]) AS work_id
          ON CONFLICT ("user_id", "work_id") DO NOTHING
          RETURNING "work_id"
        `);
        mergedShelfCount = insertedShelf.length;
      }

      let mergedHistoryCount = 0;
      if (histories.length > 0) {
        const workIds = histories.map((item) => item.workId);
        const chapterIds = histories.map((item) => item.chapterId);
        const mangaPageIndices = histories.map((item) => item.mangaPageIndex);
        const mangaTotalPages = histories.map((item) => item.mangaTotalPages);
        const novelPercentages = histories.map((item) => item.novelPercentage);
        const novelAnchorIndices = histories.map((item) => item.novelAnchorIndex);
        const novelOffsetRatios = histories.map((item) => item.novelOffsetRatio);
        const lastReadAts = histories.map((item) => item.lastReadAt);

        const mergedHistories = await tx.$queryRaw<Array<WorkIdSqlRow>>(Prisma.sql`
          INSERT INTO "UserReadingHistory" (
            "user_id",
            "work_id",
            "chapter_id",
            "manga_page_index",
            "manga_total_pages",
            "novel_percentage",
            "novel_anchor_index",
            "novel_offset_ratio",
            "last_read_at",
            "updated_at"
          )
          SELECT
            ${userId},
            h.work_id,
            h.chapter_id,
            h.manga_page_index,
            h.manga_total_pages,
            h.novel_percentage,
            h.novel_anchor_index,
            h.novel_offset_ratio,
            h.last_read_at,
            CURRENT_TIMESTAMP
          FROM unnest(
            ${workIds}::integer[],
            ${chapterIds}::integer[],
            ${mangaPageIndices}::integer[],
            ${mangaTotalPages}::integer[],
            ${novelPercentages}::double precision[],
            ${novelAnchorIndices}::integer[],
            ${novelOffsetRatios}::double precision[],
            ${lastReadAts}::timestamptz[]
          ) AS h(
            work_id,
            chapter_id,
            manga_page_index,
            manga_total_pages,
            novel_percentage,
            novel_anchor_index,
            novel_offset_ratio,
            last_read_at
          )
          ON CONFLICT ("user_id", "work_id") DO UPDATE SET
            "chapter_id" = EXCLUDED."chapter_id",
            "manga_page_index" = EXCLUDED."manga_page_index",
            "manga_total_pages" = EXCLUDED."manga_total_pages",
            "novel_percentage" = EXCLUDED."novel_percentage",
            "novel_anchor_index" = EXCLUDED."novel_anchor_index",
            "novel_offset_ratio" = EXCLUDED."novel_offset_ratio",
            "last_read_at" = EXCLUDED."last_read_at",
            "updated_at" = CURRENT_TIMESTAMP
          WHERE EXCLUDED."last_read_at" > "UserReadingHistory"."last_read_at"
          RETURNING "work_id"
        `);
        mergedHistoryCount = mergedHistories.length;
      }

      return { mergedShelfCount, mergedHistoryCount };
    });
  }
}
