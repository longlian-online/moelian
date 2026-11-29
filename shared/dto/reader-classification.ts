import { z } from 'zod';

import {
  MAX_READER_CLASSIFICATION_GENRES,
  MIN_READER_CLASSIFICATION_GENRES,
} from '#shared/readerClassification';
import type { EndingTagName } from '#shared/readerClassification';
import type { ReaderClassificationScene, SerialStatus } from '~~/generated/prisma/browser';

const positiveInt = z.number().int().min(1).max(2_147_483_647);

export const ReaderClassificationSubmitReq = z.strictObject({
  workId: positiveInt,
  chapterId: positiveInt,
  genreTagIds: z
    .array(positiveInt)
    .transform((ids) => [...new Set(ids)])
    .refine(
      (ids) => ids.length >= MIN_READER_CLASSIFICATION_GENRES,
      `请至少选择 ${MIN_READER_CLASSIFICATION_GENRES} 个不同的题材标签`,
    )
    .refine(
      (ids) => ids.length <= MAX_READER_CLASSIFICATION_GENRES,
      `最多只能选择 ${MAX_READER_CLASSIFICATION_GENRES} 个题材标签`,
    ),
  endingTagId: positiveInt
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  requestId: z.uuid().transform((value) => value.toLowerCase()),
});

export type ReaderClassificationSubmitReq = z.output<typeof ReaderClassificationSubmitReq>;

export interface ReaderClassificationSubmitRes {
  scene: ReaderClassificationScene;
}

export interface AdminWorkClassificationGenreItem {
  tagId: number;
  content: string;
  deleted: boolean;
  total: number;
  firstChapter: number;
  serialLatestChapter: number;
  completedLastChapter: number;
}

interface AdminWorkClassificationEndingItem {
  content: EndingTagName;
  count: number;
}

export interface AdminWorkReaderClassificationSummaryRes {
  workId: number;
  title: string;
  serialStatus: SerialStatus;
  officialTags: Array<string>;
  totals: {
    all: number;
    firstChapter: number;
    serialLatestChapter: number;
    completedLastChapter: number;
  };
  endings: Array<AdminWorkClassificationEndingItem>;
  genres: Array<AdminWorkClassificationGenreItem>;
}
