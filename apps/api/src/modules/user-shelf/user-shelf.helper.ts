import { ContentType } from '@moelian/contracts/common';
import type { UserReadingPosition } from '@moelian/contracts/user';
import type { Models, Shape } from '@moelian/db';

import type { HistoryProgressRow } from './user-shelf.repository.ts';

export type HistoryPositionColumns = Shape<
  Models.public_UserReadingHistory,
  {
    '+':
      | 'manga_page_index'
      | 'manga_total_pages'
      | 'novel_percentage'
      | 'novel_anchor_index'
      | 'novel_offset_ratio';
  }
>;

const clampUnitInterval = (value: number): number => Math.min(1, Math.max(0, value));

export const positionMatchesContentType = (
  contentType: ContentType,
  position: UserReadingPosition,
): boolean =>
  (contentType === ContentType.Manga && position.kind === 'manga') ||
  (contentType === ContentType.Novel && position.kind === 'novel');

export const normalizeReadingPosition = (
  contentType: ContentType,
  position: UserReadingPosition,
  chapterPageCount: number | null,
): UserReadingPosition => {
  if (contentType === ContentType.Manga) {
    const rawPageIndex = position.kind === 'manga' ? position.pageIndex : 0;
    const rawTotalPages = position.kind === 'manga' ? position.totalPages : 0;
    const totalPages = Math.max(0, chapterPageCount ?? rawTotalPages);
    const pageIndex = totalPages > 0 ? Math.min(Math.max(0, rawPageIndex), totalPages - 1) : 0;
    return {
      kind: 'manga',
      pageIndex,
      totalPages,
    };
  }

  return {
    kind: 'novel',
    percentage: clampUnitInterval(position.kind === 'novel' ? position.percentage : 0),
    anchorIndex: Math.max(0, position.kind === 'novel' ? position.anchorIndex : 0),
    offsetRatio: clampUnitInterval(position.kind === 'novel' ? position.offsetRatio : 0),
  };
};

export const toHistoryPositionColumns = (position: UserReadingPosition): HistoryPositionColumns => {
  if (position.kind === 'manga') {
    return {
      manga_page_index: position.pageIndex,
      manga_total_pages: position.totalPages,
      novel_percentage: null,
      novel_anchor_index: null,
      novel_offset_ratio: null,
    };
  }

  return {
    manga_page_index: null,
    manga_total_pages: null,
    novel_percentage: position.percentage,
    novel_anchor_index: position.anchorIndex,
    novel_offset_ratio: position.offsetRatio,
  };
};

export const resolvePositionFromHistoryRow = (
  contentType: ContentType,
  row: HistoryProgressRow,
  chapterPageCount: number | null,
): UserReadingPosition => {
  const rawPosition: UserReadingPosition =
    contentType === ContentType.Manga
      ? {
          kind: 'manga',
          pageIndex: row.manga_page_index ?? 0,
          totalPages: row.manga_total_pages ?? 0,
        }
      : {
          kind: 'novel',
          percentage: row.novel_percentage ?? 0,
          anchorIndex: row.novel_anchor_index ?? 0,
          offsetRatio: row.novel_offset_ratio ?? 0,
        };
  return normalizeReadingPosition(contentType, rawPosition, chapterPageCount);
};
