import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type {
  UserHistoryListOutput,
  UserHistoryListQuery,
  UserReadingProgressSummary,
  UserRemovedCountOutput,
  UserUpsertHistoryBody,
} from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';
import { Prisma, PublishStatus } from '@moelian/db';

import {
  normalizeReadingPosition,
  positionMatchesContentType,
  toHistoryPositionColumns,
} from './user-shelf.helper.ts';
import { UserShelfMapper } from './user-shelf.mapper.ts';
import { HISTORY_PAGE_SELECT, UserShelfRepository } from './user-shelf.repository.ts';
import type { HistoryProgressRow } from './user-shelf.repository.ts';

@Injectable()
export class UserHistoryService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: UserShelfRepository,
    private readonly mapper: UserShelfMapper,
  ) {}

  async list(userId: number, query: UserHistoryListQuery): Promise<UserHistoryListOutput> {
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

    const lookup = await this.repository.lookupWorkChapterMeta(
      rows.map((row) => ({ workId: row.work_id, chapterId: row.chapter_id })),
    );

    return {
      items: rows.map((row) => this.mapper.toHistoryItem(row, lookup)),
      total,
    };
  }

  async upsert(
    userId: number,
    workId: number,
    body: UserUpsertHistoryBody,
  ): Promise<UserReadingProgressSummary> {
    const chapter = await this.repository.findPublishedChapterMeta(workId, body.chapterId);
    if (!chapter) {
      throw new AppError('NOT_FOUND', '作品或章节不存在');
    }

    if (!positionMatchesContentType(chapter.work_content_type, body.position)) {
      throw new AppError('BAD_REQUEST', '阅读位置类型与作品类型不匹配');
    }

    const normalized = normalizeReadingPosition(
      chapter.work_content_type,
      body.position,
      chapter.page_count,
    );
    const columns = toHistoryPositionColumns(normalized);

    // 裸 SQL 插入需显式维护 updated_at（Prisma @updatedAt 不生成列默认值），统一以服务端 CURRENT_TIMESTAMP 落库。
    const rows = await this.db.$queryRaw<Array<HistoryProgressRow>>(Prisma.sql`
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
        ${userId},
        ${workId},
        ${chapter.id},
        ${columns.manga_page_index},
        ${columns.manga_total_pages},
        ${columns.novel_percentage},
        ${columns.novel_anchor_index},
        ${columns.novel_offset_ratio},
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("user_id", "work_id") DO UPDATE SET
        "chapter_id" = EXCLUDED."chapter_id",
        "manga_page_index" = EXCLUDED."manga_page_index",
        "manga_total_pages" = EXCLUDED."manga_total_pages",
        "novel_percentage" = EXCLUDED."novel_percentage",
        "novel_anchor_index" = EXCLUDED."novel_anchor_index",
        "novel_offset_ratio" = EXCLUDED."novel_offset_ratio",
        "last_read_at" = CURRENT_TIMESTAMP,
        "updated_at" = CURRENT_TIMESTAMP
      RETURNING
        "chapter_id",
        "manga_page_index",
        "manga_total_pages",
        "novel_percentage",
        "novel_anchor_index",
        "novel_offset_ratio",
        "last_read_at"
    `);
    const stored = rows[0];
    if (!stored) {
      throw new Error(`Failed to upsert reading history (${userId}, ${workId})`);
    }

    return this.mapper.toReadingProgressSummary(chapter.work_content_type, stored, chapter);
  }

  async batchRemove(userId: number, workIds: Array<number>): Promise<UserRemovedCountOutput> {
    const uniqueWorkIds = [...new Set(workIds)];
    if (uniqueWorkIds.length === 0) {
      return { removedCount: 0 };
    }
    const result = await this.db.userReadingHistory.deleteMany({
      where: {
        user_id: userId,
        work_id: { in: uniqueWorkIds },
      },
    });
    return { removedCount: result.count };
  }
}
