import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { PublishStatus } from '@moelian/contracts/common';
import type {
  UserRemovedCountOutput,
  UserShelfAddOutput,
  UserShelfListOutput,
  UserShelfListQuery,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';
import { and, notDeleted } from '@moelian/db';

import { UserShelfMapper } from './user-shelf.mapper.ts';
import {
  HISTORY_PROGRESS_FIELDS,
  PUBLISHED_WORK_FIELDS,
  UserShelfRepository,
} from './user-shelf.repository.ts';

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
    const work = await this.db.orm.public.Work.where({
      id: workId,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .select(...PUBLISHED_WORK_FIELDS)
      .first();
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }

    const stored = await this.db.orm.public.UserShelfItem.select('saved_at').upsert({
      create: { user_id: userId, work_id: workId },
      update: {},
    });
    return {
      workId,
      savedAt: stored.saved_at.toISOString(),
    };
  }

  async remove(userId: number, workId: number): Promise<void> {
    await this.db.orm.public.UserShelfItem.where({
      user_id: userId,
      work_id: workId,
    }).deleteAndCount();
  }

  async batchRemove(userId: number, workIds: Array<number>): Promise<UserRemovedCountOutput> {
    const uniqueWorkIds = [...new Set(workIds)];
    if (uniqueWorkIds.length === 0) {
      return { removedCount: 0 };
    }
    const removedCount = await this.db.orm.public.UserShelfItem.where((s) =>
      and(s.user_id.eq(userId), s.work_id.in(uniqueWorkIds)),
    ).deleteAndCount();
    return { removedCount };
  }

  async getWorkState(userId: number, workId: number): Promise<UserWorkShelfState> {
    const work = await this.db.orm.public.Work.where({
      id: workId,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .select(...PUBLISHED_WORK_FIELDS)
      .first();
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }

    const [shelfItem, history] = await Promise.all([
      this.db.orm.public.UserShelfItem.whereUnique({ user_id: userId, work_id: workId })
        .select('saved_at')
        .first(),
      this.db.orm.public.UserReadingHistory.whereUnique({ user_id: userId, work_id: workId })
        .select(...HISTORY_PROGRESS_FIELDS)
        .first(),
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
