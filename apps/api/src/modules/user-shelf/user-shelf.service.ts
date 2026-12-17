import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import type {
  UserMergeLocalShelfBody,
  UserMergeLocalShelfOutput,
  UserRemovedCountOutput,
  UserShelfAddOutput,
  UserShelfListOutput,
  UserShelfListQuery,
  UserWorkShelfState,
} from '@moelian/contracts/user';

import {
  clampClientTimestamp,
  normalizePositionColumns,
  positionMatchesContentType,
} from './user-history.service.ts';
import { UserShelfMapper } from './user-shelf.mapper.ts';
import { UserShelfRepository } from './user-shelf.repository.ts';
import type { UpsertHistoryInput } from './user-shelf.repository.ts';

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
        ? ((await this.repository.findPublishedChapterMeta(workId, history.chapter_id)) ??
          undefined)
        : undefined;

    return this.mapper.toWorkState(
      workId,
      work.content_type,
      shelfItem?.saved_at ?? null,
      history,
      chapterMeta,
    );
  }

  async mergeLocal(
    userId: number,
    body: UserMergeLocalShelfBody,
  ): Promise<UserMergeLocalShelfOutput> {
    const nowMs = Date.now();
    const uniqueShelfIds = [...new Set(body.shelfWorkIds ?? [])];
    const rawHistories = body.histories ?? [];
    const uniqueChapterIds = [...new Set(rawHistories.map((item) => item.chapterId))];

    const [publishedWorkIds, publishedChapters] = await Promise.all([
      this.repository.findPublishedWorkIds(uniqueShelfIds),
      this.repository.findPublishedChaptersByIds(uniqueChapterIds),
    ]);

    let skippedCount = 0;
    const validShelfWorkIds: Array<number> = [];
    for (const workId of uniqueShelfIds) {
      if (publishedWorkIds.has(workId)) {
        validShelfWorkIds.push(workId);
      } else {
        skippedCount += 1;
      }
    }

    const latestByWorkId = new Map<number, UpsertHistoryInput>();
    for (const item of rawHistories) {
      const chapter = publishedChapters.get(item.chapterId);
      if (
        !chapter ||
        chapter.work_id !== item.workId ||
        !positionMatchesContentType(chapter.work.content_type, item.position)
      ) {
        skippedCount += 1;
        continue;
      }

      const lastReadAt = clampClientTimestamp(item.clientUpdatedAt, nowMs);
      const existing = latestByWorkId.get(item.workId);
      if (existing && existing.lastReadAt.getTime() >= lastReadAt.getTime()) {
        continue;
      }

      latestByWorkId.set(item.workId, {
        userId,
        workId: item.workId,
        chapterId: chapter.id,
        ...normalizePositionColumns(item.position, chapter.page_count),
        lastReadAt,
      });
    }

    const validHistories = [...latestByWorkId.values()];
    if (validShelfWorkIds.length === 0 && validHistories.length === 0) {
      return {
        mergedShelfCount: 0,
        mergedHistoryCount: 0,
        skippedCount,
      };
    }

    const { mergedShelfCount, mergedHistoryCount } = await this.repository.mergeLocalInTx(
      userId,
      validShelfWorkIds,
      validHistories,
    );

    return {
      mergedShelfCount,
      mergedHistoryCount,
      skippedCount,
    };
  }
}
