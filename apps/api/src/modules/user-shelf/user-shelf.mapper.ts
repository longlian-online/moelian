import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { ContentType } from '@moelian/contracts/common';
import type {
  UserHistoryItem,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfWork,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import { computeHasNewChapter } from '@moelian/contracts/user';
import type { Models, Shape } from '@moelian/db';

import { resolvePositionFromHistoryRow } from './user-shelf.helper.ts';
import type {
  HistoryPageRow,
  HistoryProgressRow,
  PublishedChapterMeta,
  ShelfListSqlRow,
  WorkChapterLookupResult,
} from './user-shelf.repository.ts';

type ShelfWorkSource = Shape<
  Models.public_Work,
  {
    '+': 'id' | 'title' | 'author' | 'content_type' | 'serial_status' | 'last_chapter_published_at';
  }
> & {
  coverKey: string | null;
};

@Injectable()
export class UserShelfMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toReadingProgressSummary(
    contentType: ContentType,
    row: HistoryProgressRow,
    chapterMeta: PublishedChapterMeta | null | undefined,
  ): UserReadingProgressSummary {
    const position = resolvePositionFromHistoryRow(
      contentType,
      row,
      chapterMeta?.page_count ?? null,
    );
    return {
      chapterId: chapterMeta ? chapterMeta.id : null,
      chapterTitle: chapterMeta ? chapterMeta.title : null,
      chapterIndex: chapterMeta ? chapterMeta.chapter_index : null,
      chapterAvailable: chapterMeta !== undefined && chapterMeta !== null,
      position,
      lastReadAt: row.last_read_at.toISOString(),
    };
  }

  toShelfItem(row: ShelfListSqlRow, lookup: WorkChapterLookupResult): UserShelfItem {
    const work = this.toShelfWork(
      {
        id: row.work_id,
        title: row.title,
        author: row.author,
        content_type: row.content_type,
        serial_status: row.serial_status,
        coverKey: row.cover_key,
        last_chapter_published_at: row.last_chapter_published_at,
      },
      lookup.publishedCountByWorkId.get(row.work_id) ?? 0,
    );
    const readingProgress = row.last_read_at
      ? this.toReadingProgressSummary(
          row.content_type,
          {
            work_id: row.work_id,
            chapter_id: row.history_chapter_id,
            manga_page_index: row.manga_page_index,
            manga_total_pages: row.manga_total_pages,
            novel_percentage: row.novel_percentage,
            novel_anchor_index: row.novel_anchor_index,
            novel_offset_ratio: row.novel_offset_ratio,
            last_read_at: row.last_read_at,
          },
          row.history_chapter_id !== null
            ? lookup.chapterMetaById.get(row.history_chapter_id)
            : undefined,
        )
      : null;

    return {
      work,
      savedAt: row.saved_at.toISOString(),
      readingProgress,
      hasNewChapter: computeHasNewChapter(row.last_chapter_published_at, row.last_read_at),
    };
  }

  toHistoryItem(row: HistoryPageRow, lookup: WorkChapterLookupResult): UserHistoryItem {
    const work = this.toShelfWork(
      {
        id: row.work.id,
        title: row.work.title,
        author: row.work.author,
        content_type: row.work.content_type,
        serial_status: row.work.serial_status,
        coverKey: row.work.cover?.key ?? null,
        last_chapter_published_at: row.work.last_chapter_published_at,
      },
      lookup.publishedCountByWorkId.get(row.work_id) ?? 0,
    );
    const chapterMeta =
      row.chapter_id !== null ? lookup.chapterMetaById.get(row.chapter_id) : undefined;

    return {
      work,
      readingProgress: this.toReadingProgressSummary(row.work.content_type, row, chapterMeta),
    };
  }

  toWorkState(
    workId: number,
    contentType: ContentType,
    savedAt: Date | null,
    history: HistoryProgressRow | null,
    chapterMeta: PublishedChapterMeta | null | undefined,
  ): UserWorkShelfState {
    return {
      workId,
      inShelf: savedAt !== null,
      savedAt: savedAt ? savedAt.toISOString() : null,
      readingProgress: history
        ? this.toReadingProgressSummary(contentType, history, chapterMeta)
        : null,
    };
  }

  private toShelfWork(work: ShelfWorkSource, publishedChapterCount: number): UserShelfWork {
    return {
      id: work.id,
      title: work.title,
      author: work.author,
      contentType: work.content_type,
      serialStatus: work.serial_status,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(
        work.coverKey ? { key: work.coverKey } : null,
        'cover_sm',
      ),
      publishedChapterCount,
      lastChapterPublishedAt: work.last_chapter_published_at
        ? work.last_chapter_published_at.toISOString()
        : null,
    };
  }
}
