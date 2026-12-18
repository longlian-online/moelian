import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import type {
  UserRemovedCountOutput,
  UserShelfAddOutput,
  UserShelfListOutput,
  UserShelfListQuery,
  UserWorkShelfState,
} from '@moelian/contracts/user';

import { UserShelfMapper } from './user-shelf.mapper.ts';
import { UserShelfRepository } from './user-shelf.repository.ts';

@Injectable()
export class UserShelfService {
  constructor(
    private readonly repository: UserShelfRepository,
    private readonly mapper: UserShelfMapper,
  ) {}

  async list(userId: number, query: UserShelfListQuery): Promise<UserShelfListOutput> {
    const { rows, total } = await this.repository.findShelfPage(userId, query);
    const workIds = rows.map((row) => row.work_id);
    const chapterTargets = rows.flatMap((row) =>
      row.history_chapter_id !== null
        ? [{ workId: row.work_id, chapterId: row.history_chapter_id }]
        : [],
    );
    const lookup = await this.repository.lookupWorkChapterMeta(workIds, chapterTargets);

    return {
      items: rows.map((row) => this.mapper.toShelfItem(row, lookup)),
      total,
    };
  }

  async add(userId: number, workId: number): Promise<UserShelfAddOutput> {
    const work = await this.repository.findPublishedWork(workId);
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }
    const savedAt = await this.repository.upsertShelfItem(userId, workId);
    return {
      workId,
      savedAt: savedAt.toISOString(),
    };
  }

  async remove(userId: number, workId: number): Promise<void> {
    await this.repository.deleteShelfItems(userId, [workId]);
  }

  async batchRemove(userId: number, workIds: Array<number>): Promise<UserRemovedCountOutput> {
    const uniqueWorkIds = [...new Set(workIds)];
    const removedCount = await this.repository.deleteShelfItems(userId, uniqueWorkIds);
    return { removedCount };
  }

  async getWorkState(userId: number, workId: number): Promise<UserWorkShelfState> {
    const work = await this.repository.findPublishedWork(workId);
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }

    const { shelfItem, history } = await this.repository.findWorkState(userId, workId);
    const chapterMeta =
      history && history.chapter_id !== null
        ? (
            await this.repository.findPublishedChapterMetaMap([
              { workId, chapterId: history.chapter_id },
            ])
          ).get(history.chapter_id)
        : undefined;

    return this.mapper.toWorkState(
      workId,
      work.content_type,
      shelfItem?.saved_at ?? null,
      history,
      chapterMeta,
    );
  }
}
