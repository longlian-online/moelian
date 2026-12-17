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

const positionMatchesContentType = (
  contentType: ContentType,
  position: UserReadingPosition,
): boolean =>
  (contentType === ContentType.Manga && position.kind === 'manga') ||
  (contentType === ContentType.Novel && position.kind === 'novel');

const normalizePositionColumns = (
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
    const chapterTargets = rows.flatMap((row) =>
      row.chapter_id !== null ? [{ workId: row.work_id, chapterId: row.chapter_id }] : [],
    );
    const lookup = await this.repository.lookupWorkChapterMeta(workIds, chapterTargets);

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
    const chapter = (
      await this.repository.findPublishedChapterMetaMap([{ workId, chapterId: body.chapterId }])
    ).get(body.chapterId);
    if (!chapter) {
      throw new AppError('NOT_FOUND', '作品或章节不存在');
    }

    if (!positionMatchesContentType(chapter.work_content_type, body.position)) {
      throw new AppError('BAD_REQUEST', '阅读位置类型与作品类型不匹配');
    }

    const columns = normalizePositionColumns(body.position, chapter.page_count);

    const stored = await this.repository.upsertReadingHistory({
      userId,
      workId,
      chapterId: chapter.id,
      ...columns,
    });

    return this.mapper.toReadingProgressSummary(chapter.work_content_type, stored, chapter);
  }

  async batchRemove(userId: number, workIds: Array<number>): Promise<UserRemovedCountOutput> {
    const uniqueWorkIds = [...new Set(workIds)];
    const removedCount = await this.repository.deleteHistoryItems(userId, uniqueWorkIds);
    return { removedCount };
  }
}
