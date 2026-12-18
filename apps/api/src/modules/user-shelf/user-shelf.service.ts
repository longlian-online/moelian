import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type {
  UserRemovedCountOutput,
  UserShelfAddOutput,
  UserShelfListOutput,
  UserShelfListQuery,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import type { DbClient, UserShelfItem } from '@moelian/db';
import { Prisma, PublishStatus } from '@moelian/db';

import { UserShelfMapper } from './user-shelf.mapper.ts';
import {
  HISTORY_PROGRESS_SELECT,
  PUBLISHED_WORK_SELECT,
  UserShelfRepository,
} from './user-shelf.repository.ts';

type SavedAtSqlRow = Pick<UserShelfItem, 'saved_at'>;

@Injectable()
export class UserShelfService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: UserShelfRepository,
    private readonly mapper: UserShelfMapper,
  ) {}

  async list(userId: number, query: UserShelfListQuery): Promise<UserShelfListOutput> {
    const { rows, total } = await this.repository.findShelfPage(userId, query);
    const lookup = await this.repository.lookupWorkChapterMeta(
      rows.map((row) => ({ workId: row.work_id, chapterId: row.history_chapter_id })),
    );

    return {
      items: rows.map((row) => this.mapper.toShelfItem(row, lookup)),
      total,
    };
  }

  async add(userId: number, workId: number): Promise<UserShelfAddOutput> {
    const work = await this.db.work.findFirst({
      where: {
        id: workId,
        deleted_at: null,
        status: PublishStatus.Published,
      },
      select: PUBLISHED_WORK_SELECT,
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }

    // 单句 DO UPDATE 原地保留 saved_at 并直接 RETURNING，消除冲突回查与并发 DELETE 竞态。
    const rows = await this.db.$queryRaw<Array<SavedAtSqlRow>>(Prisma.sql`
      INSERT INTO "UserShelfItem" ("user_id", "work_id")
      VALUES (${userId}, ${workId})
      ON CONFLICT ("user_id", "work_id") DO UPDATE SET
        "saved_at" = "UserShelfItem"."saved_at"
      RETURNING "saved_at"
    `);
    const savedAt = rows[0]?.saved_at;
    if (!savedAt) {
      throw new Error(`Failed to upsert shelf item (${userId}, ${workId})`);
    }
    return {
      workId,
      savedAt: savedAt.toISOString(),
    };
  }

  async remove(userId: number, workId: number): Promise<void> {
    await this.db.userShelfItem.deleteMany({
      where: {
        user_id: userId,
        work_id: workId,
      },
    });
  }

  async batchRemove(userId: number, workIds: Array<number>): Promise<UserRemovedCountOutput> {
    const uniqueWorkIds = [...new Set(workIds)];
    if (uniqueWorkIds.length === 0) {
      return { removedCount: 0 };
    }
    const result = await this.db.userShelfItem.deleteMany({
      where: {
        user_id: userId,
        work_id: { in: uniqueWorkIds },
      },
    });
    return { removedCount: result.count };
  }

  async getWorkState(userId: number, workId: number): Promise<UserWorkShelfState> {
    const work = await this.db.work.findFirst({
      where: {
        id: workId,
        deleted_at: null,
        status: PublishStatus.Published,
      },
      select: PUBLISHED_WORK_SELECT,
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }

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

    const chapterMeta =
      history && history.chapter_id !== null
        ? await this.repository.findPublishedChapterMeta(workId, history.chapter_id)
        : null;

    return this.mapper.toWorkState(
      workId,
      work.content_type,
      shelfItem?.saved_at ?? null,
      history,
      chapterMeta,
    );
  }
}
