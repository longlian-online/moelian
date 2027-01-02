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
import { and } from '@moelian/db';

import {
  normalizeReadingPosition,
  positionMatchesContentType,
  toHistoryPositionColumns,
} from './user-shelf.helper.ts';
import { UserShelfMapper } from './user-shelf.mapper.ts';
import { buildPublishedWorkFilter, UserShelfRepository } from './user-shelf.repository.ts';

@Injectable()
export class UserHistoryService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: UserShelfRepository,
    private readonly mapper: UserShelfMapper,
  ) {}

  async list(userId: number, query: UserHistoryListQuery): Promise<UserHistoryListOutput> {
    const workFilter = buildPublishedWorkFilter(query.contentType);
    const filtered = this.db.orm.public.UserReadingHistory.where((h) =>
      and(h.user_id.eq(userId), h.work.some(workFilter)),
    );
    const skip = (query.page - 1) * query.limit;

    const [{ count: total }, rows] = await Promise.all([
      filtered.aggregate((a) => ({ count: a.count() })),
      filtered
        .with(this.repository.withHistoryPage)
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

    const now = new Date();
    const payload = {
      chapter_id: chapter.id,
      ...columns,
      last_read_at: now,
    };
    const stored = await this.db.orm.public.UserReadingHistory.with(
      this.repository.withHistoryProgress,
    ).upsert({
      create: {
        user_id: userId,
        work_id: workId,
        ...payload,
      },
      update: payload,
    });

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
