import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { PublishStatus } from '@moelian/contracts/common';
import type {
  UserHistoryListOutput,
  UserHistoryListQuery,
  UserReadingProgressSummary,
  UserRemovedCountOutput,
  UserUpsertHistoryBody,
} from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';
import { and, countRows, param } from '@moelian/db';

import {
  normalizeReadingPosition,
  positionMatchesContentType,
  toHistoryPositionColumns,
} from './user-shelf.helper.ts';
import { UserShelfMapper } from './user-shelf.mapper.ts';
import { HISTORY_PROGRESS_FIELDS, UserShelfRepository } from './user-shelf.repository.ts';

@Injectable()
export class UserHistoryService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: UserShelfRepository,
    private readonly mapper: UserShelfMapper,
  ) {}

  async list(userId: number, query: UserHistoryListQuery): Promise<UserHistoryListOutput> {
    const filtered = this.db.orm.public.UserReadingHistory.where((h) =>
      and(
        h.user_id.eq(userId),
        h.work.some(
          query.contentType !== undefined
            ? {
                deleted_at: null,
                status: PublishStatus.Published,
                content_type: query.contentType,
              }
            : {
                deleted_at: null,
                status: PublishStatus.Published,
              },
        ),
      ),
    );
    const skip = (query.page - 1) * query.limit;

    const [total, rows] = await Promise.all([
      countRows(filtered),
      filtered
        .select('work_id', ...HISTORY_PROGRESS_FIELDS)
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
        )
        .orderBy([(h) => h.last_read_at.desc(), (h) => h.work_id.desc()])
        .offset(skip)
        .limit(query.limit)
        .all(),
    ]);

    const lookup = await this.repository.lookupWorkChapterMeta(
      rows.map((row) => ({ workId: row.work_id, chapterId: row.chapter_id })),
    );

    return {
      items: rows.flatMap((row) =>
        row.work ? [this.mapper.toHistoryItem({ ...row, work: row.work }, lookup)] : [],
      ),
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

    // 裸 SQL 插入需显式维护 updated_at，统一以服务端 CURRENT_TIMESTAMP 落库。
    const historyCols = this.db.sql.public.UserReadingHistory.columns;
    const upsertPlan = this.db.raw.sql`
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
        ${param(columns.manga_page_index, { codecId: 'pg/int4@1' })},
        ${param(columns.manga_total_pages, { codecId: 'pg/int4@1' })},
        ${param(columns.novel_percentage, { codecId: 'pg/float8@1' })},
        ${param(columns.novel_anchor_index, { codecId: 'pg/int4@1' })},
        ${param(columns.novel_offset_ratio, { codecId: 'pg/float8@1' })},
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
    `
      .returnsRow({
        chapter_id: historyCols.chapter_id,
        manga_page_index: historyCols.manga_page_index,
        manga_total_pages: historyCols.manga_total_pages,
        novel_percentage: historyCols.novel_percentage,
        novel_anchor_index: historyCols.novel_anchor_index,
        novel_offset_ratio: historyCols.novel_offset_ratio,
        last_read_at: historyCols.last_read_at,
      })
      .build();
    const rows = await this.db.query(upsertPlan);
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
    const removedCount = await this.db.orm.public.UserReadingHistory.where((h) =>
      and(h.user_id.eq(userId), h.work_id.in(uniqueWorkIds)),
    ).deleteAndCount();
    return { removedCount };
  }
}
