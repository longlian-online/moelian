import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type {
  UserHistoryItem,
  UserReadingPosition,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfWork,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import { ContentType } from '@moelian/db';

import type {
  HistoryPageRow,
  HistoryProgressRow,
  PublishedChapterMeta,
  ShelfListSqlRow,
  WorkChapterLookupResult,
} from './user-shelf.repository.ts';

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

@Injectable()
export class UserShelfMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toReadingProgressSummary(
    contentType: ContentType,
    row: HistoryProgressRow,
    chapterMeta: PublishedChapterMeta | undefined,
  ): UserReadingProgressSummary {
    const position = this.resolvePosition(contentType, row, chapterMeta);
    return {
      chapterId: chapterMeta ? chapterMeta.id : null,
      chapterTitle: chapterMeta ? chapterMeta.title : null,
      chapterIndex: chapterMeta ? chapterMeta.chapter_index : null,
      chapterAvailable: chapterMeta !== undefined,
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

    const hasNewChapter =
      row.last_read_at !== null &&
      row.last_chapter_published_at !== null &&
      row.last_chapter_published_at.getTime() > row.last_read_at.getTime();

    return {
      work,
      savedAt: row.saved_at.toISOString(),
      readingProgress,
      hasNewChapter,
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
    chapterMeta: PublishedChapterMeta | undefined,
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

  private toShelfWork(
    work: {
      id: number;
      title: string;
      author: string;
      content_type: ContentType;
      serial_status: UserShelfWork['serialStatus'];
      coverKey: string | null;
      last_chapter_published_at: Date | null;
    },
    publishedChapterCount: number,
  ): UserShelfWork {
    return {
      id: work.id,
      title: work.title,
      author: work.author,
      contentType: work.content_type,
      serialStatus: work.serial_status,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(
        work.coverKey ? { key: work.coverKey } : null,
      ),
      publishedChapterCount,
      lastChapterPublishedAt: work.last_chapter_published_at
        ? work.last_chapter_published_at.toISOString()
        : null,
    };
  }

  private resolvePosition(
    contentType: ContentType,
    row: HistoryProgressRow,
    chapterMeta: PublishedChapterMeta | undefined,
  ): UserReadingPosition {
    if (contentType === ContentType.Manga) {
      const totalPages = Math.max(0, chapterMeta?.page_count ?? row.manga_total_pages ?? 0);
      const rawIndex = Math.max(0, row.manga_page_index ?? 0);
      const pageIndex = totalPages > 0 ? Math.min(rawIndex, totalPages - 1) : 0;
      return {
        kind: 'manga',
        pageIndex,
        totalPages,
      };
    }

    return {
      kind: 'novel',
      percentage: clamp(row.novel_percentage ?? 0, 0, 1),
      anchorIndex: Math.max(0, row.novel_anchor_index ?? 0),
      offsetRatio: clamp(row.novel_offset_ratio ?? 0, 0, 1),
    };
  }
}
