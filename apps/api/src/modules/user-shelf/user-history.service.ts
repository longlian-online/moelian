import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import type {
  UserHistoryListOutput,
  UserHistoryListQuery,
  UserReadingPosition,
  UserReadingProgressSummary,
  UserRemovedCountOutput,
  UserUpsertHistoryBody,
} from '@moelian/contracts/user';
import { ContentType } from '@moelian/db';

import { UserShelfMapper } from './user-shelf.mapper.ts';
import { UserShelfRepository } from './user-shelf.repository.ts';
import type { UpsertHistoryInput } from './user-shelf.repository.ts';

const MAX_CLIENT_CLOCK_SKEW_MS = 5 * 60 * 1000;

export const clampClientTimestamp = (iso: string | undefined, nowMs: number): Date => {
  if (!iso) {
    return new Date(nowMs);
  }
  const parsedMs = Date.parse(iso);
  if (!Number.isFinite(parsedMs) || parsedMs > nowMs + MAX_CLIENT_CLOCK_SKEW_MS) {
    return new Date(nowMs);
  }
  return new Date(parsedMs);
};

export const positionMatchesContentType = (
  contentType: ContentType,
  position: UserReadingPosition,
): boolean =>
  (contentType === ContentType.Manga && position.kind === 'manga') ||
  (contentType === ContentType.Novel && position.kind === 'novel');

export const normalizePositionColumns = (
  position: UserReadingPosition,
  chapterPageCount: number | null,
): Pick<
  UpsertHistoryInput,
  'mangaPageIndex' | 'mangaTotalPages' | 'novelPercentage' | 'novelAnchorIndex' | 'novelOffsetRatio'
> => {
  if (position.kind === 'manga') {
    const totalPages = Math.max(0, chapterPageCount ?? position.totalPages);
    const pageIndex = totalPages > 0 ? Math.min(position.pageIndex, totalPages - 1) : 0;
    return {
      mangaPageIndex: pageIndex,
      mangaTotalPages: totalPages,
      novelPercentage: null,
      novelAnchorIndex: null,
      novelOffsetRatio: null,
    };
  }

  return {
    mangaPageIndex: null,
    mangaTotalPages: null,
    novelPercentage: position.percentage,
    novelAnchorIndex: position.anchorIndex,
    novelOffsetRatio: position.offsetRatio,
  };
};

@Injectable()
export class UserHistoryService {
  constructor(
    private readonly repository: UserShelfRepository,
    private readonly mapper: UserShelfMapper,
  ) {}

  async list(userId: number, query: UserHistoryListQuery): Promise<UserHistoryListOutput> {
    const { rows, total } = await this.repository.findHistoryPage(userId, query);
    const workIds = rows.map((row) => row.work_id);
    const chapterIds = rows.map((row) => row.chapter_id).filter((id): id is number => id !== null);
    const lookup = await this.repository.lookupWorkChapterMeta(workIds, chapterIds);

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
    const chapter = await this.repository.findPublishedChapterForWork(workId, body.chapterId);
    if (!chapter) {
      throw new AppError('NOT_FOUND', '作品或章节不存在');
    }

    if (!positionMatchesContentType(chapter.work_content_type, body.position)) {
      throw new AppError('BAD_REQUEST', '阅读位置类型与作品类型不匹配');
    }

    const columns = normalizePositionColumns(body.position, chapter.page_count);
    const lastReadAt = clampClientTimestamp(body.clientUpdatedAt, Date.now());

    const stored = await this.repository.upsertReadingHistory({
      userId,
      workId,
      chapterId: chapter.id,
      ...columns,
      lastReadAt,
    });

    const lookup = await this.repository.lookupWorkChapterMeta(
      [workId],
      stored.chapter_id !== null ? [stored.chapter_id] : [],
    );
    const chapterMeta =
      stored.chapter_id !== null ? lookup.chapterMetaById.get(stored.chapter_id) : undefined;

    return this.mapper.toReadingProgressSummary(chapter.work_content_type, stored, chapterMeta);
  }

  async batchRemove(userId: number, workIds: Array<number>): Promise<UserRemovedCountOutput> {
    const uniqueWorkIds = [...new Set(workIds)];
    const removedCount = await this.repository.deleteHistoryItems(userId, uniqueWorkIds);
    return { removedCount };
  }

  async clear(userId: number): Promise<UserRemovedCountOutput> {
    const removedCount = await this.repository.clearHistory(userId);
    return { removedCount };
  }
}
