export type ReadingContentType = 'manga' | 'novel';

export interface MangaReadingPosition {
  kind: 'manga';
  pageIndex: number;
  totalPages: number;
}

export interface NovelReadingPosition {
  kind: 'novel';
  percentage: number;
  anchorIndex: number;
  offsetRatio: number;
}

type ReadingPosition = MangaReadingPosition | NovelReadingPosition;

export interface ReadingProgress {
  version: 1;
  contentType: ReadingContentType;
  ownerUserId?: number;
  workId?: number;
  chapterId: number;
  chapterNo: number;
  updatedAt: number;
  position: ReadingPosition;
}

export interface ReadingProgressStore {
  version: 1;
  records: Record<string, ReadingProgress>;
}
