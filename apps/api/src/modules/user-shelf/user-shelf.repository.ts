import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { UserHistoryListQuery, UserShelfListQuery } from '@moelian/contracts/user';
import type { ContentType, DbClient, DbTransactionClient, SerialStatus } from '@moelian/db';
import { Prisma, PublishStatus } from '@moelian/db';

export interface PublishedWorkRef {
  id: number;
  content_type: ContentType;
}

export interface PublishedChapterRef {
  id: number;
  work_id: number;
  title: string;
  page_count: number | null;
  work_content_type: ContentType;
}

export interface HistoryProgressColumns {
  chapter_id: number | null;
  manga_page_index: number | null;
  manga_total_pages: number | null;
  novel_percentage: number | null;
  novel_anchor_index: number | null;
  novel_offset_ratio: number | null;
  last_read_at: Date;
}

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

export interface HistoryListSqlRow extends HistoryProgressColumns {
  work_id: number;
  title: string;
  author: string;
  content_type: ContentType;
  serial_status: SerialStatus;
  cover_key: string | null;
  last_chapter_published_at: Date | null;
  in_shelf: boolean;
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

const escapeLikePattern = (value: string): string =>
  value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');

const buildKeywordClause = (rawKey: string | undefined): Prisma.Sql => {
  const trimmed = rawKey?.trim();
  if (!trimmed) return Prisma.empty;
  const pattern = `%${escapeLikePattern(trimmed)}%`;
  return Prisma.sql`AND (w."title" ILIKE ${pattern} ESCAPE '\\' OR w."author" ILIKE ${pattern} ESCAPE '\\')`;
};

@Injectable()
export class UserShelfRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async findPublishedWork(workId: number): Promise<PublishedWorkRef | null> {
    return this.db.work.findFirst({
      where: {
        id: workId,
        deleted_at: null,
        status: PublishStatus.Published,
      },
      select: {
        id: true,
        content_type: true,
      },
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
  ): Promise<PublishedChapterRef | null> {
    const row = await this.db.chapter.findFirst({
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
      select: {
        id: true,
        work_id: true,
        title: true,
        page_count: true,
        work: {
          select: {
            content_type: true,
          },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      work_id: row.work_id,
      title: row.title,
      page_count: row.page_count,
      work_content_type: row.work.content_type,
    };
  }

  async findPublishedChaptersByIds(
    chapterIds: Array<number>,
  ): Promise<Map<number, PublishedChapterRef>> {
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
      select: {
        id: true,
        work_id: true,
        title: true,
        page_count: true,
        work: {
          select: {
            content_type: true,
          },
        },
      },
    });
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          work_id: row.work_id,
          title: row.title,
          page_count: row.page_count,
          work_content_type: row.work.content_type,
        },
      ]),
    );
  }

  async lookupWorkChapterMeta(
    workIds: Array<number>,
    chapterIds: Array<number>,
  ): Promise<WorkChapterLookupResult> {
    const uniqueWorkIds = [...new Set(workIds)];
    const uniqueChapterIds = [...new Set(chapterIds)];
    if (uniqueWorkIds.length === 0) {
      return {
        publishedCountByWorkId: new Map(),
        chapterMetaById: new Map(),
      };
    }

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
      uniqueChapterIds.length > 0
        ? this.db.$queryRaw<Array<PublishedChapterMeta>>(Prisma.sql`
            WITH ranked AS (
              SELECT
                "id",
                "work_id",
                "title",
                "page_count",
                ROW_NUMBER() OVER (PARTITION BY "work_id" ORDER BY "sort_order" ASC, "id" ASC)::integer AS chapter_index
              FROM "Chapter"
              WHERE "work_id" = ANY(${uniqueWorkIds}::integer[])
                AND "deleted_at" IS NULL
                AND "status" = 'Published'
            )
            SELECT "id", "work_id", "title", "page_count", chapter_index
            FROM ranked
            WHERE "id" = ANY(${uniqueChapterIds}::integer[])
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
      ? Prisma.sql`AND w."content_type"::text = ${query.contentType}`
      : Prisma.empty;
    const serialStatusClause = query.serialStatus
      ? Prisma.sql`AND w."serial_status"::text = ${query.serialStatus}`
      : Prisma.empty;
    const keywordClause = buildKeywordClause(query.key);
    let readStatusClause = Prisma.empty;
    if (query.readStatus === 'UNREAD') {
      readStatusClause = Prisma.sql`AND h."work_id" IS NULL`;
    } else if (query.readStatus === 'READING') {
      readStatusClause = Prisma.sql`AND h."work_id" IS NOT NULL`;
    } else if (query.readStatus === 'UPDATED') {
      readStatusClause = Prisma.sql`
        AND h."work_id" IS NOT NULL
        AND w."last_chapter_published_at" IS NOT NULL
        AND w."last_chapter_published_at" > h."last_read_at"
      `;
    }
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
        LEFT JOIN "UserReadingHistory" h
          ON h."user_id" = s."user_id"
          AND h."work_id" = s."work_id"
        WHERE s."user_id" = ${userId}
          AND w."deleted_at" IS NULL
          AND w."status" = 'Published'
          ${contentTypeClause}
          ${serialStatusClause}
          ${keywordClause}
          ${readStatusClause}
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
          ${serialStatusClause}
          ${keywordClause}
          ${readStatusClause}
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
  ): Promise<{ rows: Array<HistoryListSqlRow>; total: number }> {
    const offset = (query.page - 1) * query.limit;
    const contentTypeClause = query.contentType
      ? Prisma.sql`AND w."content_type"::text = ${query.contentType}`
      : Prisma.empty;
    const serialStatusClause = query.serialStatus
      ? Prisma.sql`AND w."serial_status"::text = ${query.serialStatus}`
      : Prisma.empty;
    const keywordClause = buildKeywordClause(query.key);

    const [countRows, rows] = await Promise.all([
      this.db.$queryRaw<Array<CountSqlRow>>(Prisma.sql`
        SELECT COUNT(*)::integer AS total
        FROM "UserReadingHistory" h
        INNER JOIN "Work" w ON w."id" = h."work_id"
        WHERE h."user_id" = ${userId}
          AND w."deleted_at" IS NULL
          AND w."status" = 'Published'
          ${contentTypeClause}
          ${serialStatusClause}
          ${keywordClause}
      `),
      this.db.$queryRaw<Array<HistoryListSqlRow>>(Prisma.sql`
        SELECT
          w."id" AS work_id,
          w."title",
          w."author",
          w."content_type",
          w."serial_status",
          r."key" AS cover_key,
          w."last_chapter_published_at",
          (s."work_id" IS NOT NULL) AS in_shelf,
          h."chapter_id",
          h."manga_page_index",
          h."manga_total_pages",
          h."novel_percentage",
          h."novel_anchor_index",
          h."novel_offset_ratio",
          h."last_read_at"
        FROM "UserReadingHistory" h
        INNER JOIN "Work" w ON w."id" = h."work_id"
        LEFT JOIN "Resource" r ON r."id" = w."cover_id"
        LEFT JOIN "UserShelfItem" s
          ON s."user_id" = h."user_id"
          AND s."work_id" = h."work_id"
        WHERE h."user_id" = ${userId}
          AND w."deleted_at" IS NULL
          AND w."status" = 'Published'
          ${contentTypeClause}
          ${serialStatusClause}
          ${keywordClause}
        ORDER BY h."last_read_at" DESC, h."work_id" DESC
        LIMIT ${query.limit}
        OFFSET ${offset}
      `),
    ]);

    return {
      rows,
      total: countRows[0]?.total ?? 0,
    };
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

  async deleteShelfItem(userId: number, workId: number): Promise<void> {
    await this.db.userShelfItem.deleteMany({
      where: {
        user_id: userId,
        work_id: workId,
      },
    });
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
    history: HistoryProgressColumns | null;
  }> {
    const [shelfItem, history] = await Promise.all([
      this.db.userShelfItem.findUnique({
        where: { user_id_work_id: { user_id: userId, work_id: workId } },
        select: { saved_at: true },
      }),
      this.db.userReadingHistory.findUnique({
        where: { user_id_work_id: { user_id: userId, work_id: workId } },
        select: {
          chapter_id: true,
          manga_page_index: true,
          manga_total_pages: true,
          novel_percentage: true,
          novel_anchor_index: true,
          novel_offset_ratio: true,
          last_read_at: true,
        },
      }),
    ]);

    return { shelfItem, history };
  }

  async upsertReadingHistory(input: UpsertHistoryInput): Promise<HistoryProgressColumns> {
    return this.db.$transaction(async (tx) => {
      await this.upsertReadingHistoryInTx(tx, input, 'gte');
      const row = await tx.userReadingHistory.findUnique({
        where: {
          user_id_work_id: {
            user_id: input.userId,
            work_id: input.workId,
          },
        },
        select: {
          chapter_id: true,
          manga_page_index: true,
          manga_total_pages: true,
          novel_percentage: true,
          novel_anchor_index: true,
          novel_offset_ratio: true,
          last_read_at: true,
        },
      });
      if (!row) {
        throw new Error(`Failed to upsert reading history (${input.userId}, ${input.workId})`);
      }
      return row;
    });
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

  async clearHistory(userId: number): Promise<number> {
    const result = await this.db.userReadingHistory.deleteMany({
      where: {
        user_id: userId,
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
      for (const item of histories) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 同一事务连接内顺序 upsert 避免并发语句竞争
        const applied = await this.upsertReadingHistoryInTx(tx, item, 'gt');
        if (applied) {
          mergedHistoryCount += 1;
        }
      }

      return { mergedShelfCount, mergedHistoryCount };
    });
  }

  private async upsertReadingHistoryInTx(
    tx: DbTransactionClient,
    input: UpsertHistoryInput,
    conflictComparison: 'gte' | 'gt',
  ): Promise<boolean> {
    // 裸 SQL 插入需显式维护 updated_at（Prisma @updatedAt 不生成列默认值）。
    const whereClause =
      conflictComparison === 'gt'
        ? Prisma.sql`WHERE EXCLUDED."last_read_at" > "UserReadingHistory"."last_read_at"`
        : Prisma.sql`WHERE EXCLUDED."last_read_at" >= "UserReadingHistory"."last_read_at"`;

    const rows = await tx.$queryRaw<Array<WorkIdSqlRow>>(Prisma.sql`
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
      ${whereClause}
      RETURNING "work_id"
    `);
    return rows.length > 0;
  }
}
