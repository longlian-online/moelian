import { z } from 'zod';

import { ContentType } from '@moelian/contracts/common';
import type { LengthType, SerialStatus } from '@moelian/contracts/common';

import { WebPage } from '.';

export const WorkDetailParams = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(2147483647)),
});
export type WorkDetailParams = z.infer<typeof WorkDetailParams>;

/** 多标签匹配模式（ANY 命中任一 / ALL 命中全部），未传时由仓储层默认按 ALL 处理。 */
export const TagMatchMode = z.enum(['ANY', 'ALL']);
export type TagMatchMode = z.infer<typeof TagMatchMode>;

export const WorkListReq = z.object({
  page: WebPage,
  type: z.enum(ContentType),
  key: z.string().max(100).optional(),
  tags: z.preprocess((val) => {
    if (!val) return undefined;
    if (Array.isArray(val)) {
      const items: ReadonlyArray<unknown> = val;
      return items;
    }
    return [val];
  }, z.array(z.string()).optional()),
  tagMatchMode: TagMatchMode.optional(),
  sortType: z.enum(['UPDATE', 'PUBLISH']).optional().default('UPDATE'),
});
export type SortType = 'UPDATE' | 'PUBLISH';
export interface WorkListRes {
  total: number;
  list: Array<{
    id: number;
    title: string;
    coverUrl: string;
    author: string;
    group: string | null;
    lengthType: LengthType;
    serialType: SerialStatus;
    lastNo: number | null;
    description: string;
    chapterUpdatedAt: Date | null;
    tags: Array<string>;
    type: ContentType;
  }>;
}

export interface WorkDetailRes {
  group: string | null;
  id: number;
  title: string;
  coverUrl: string;
  author: string;
  lengthType: LengthType;
  serialType: SerialStatus;
  lastNo: number | null;
  lastChapterName: string | null;
  description: string;
  chapterUpdatedAt: Date | null;
  chapterList: Array<WorkDetailChapterItem>;
  tags: Array<string>;
}

export interface WorkDetailChapterItem {
  id: number;
  title: string;
  no: number;
}

export interface WorkContentRes {
  chapterId: number;
  type: ContentType;
  work: {
    id: number;
    title: string;
    author: string;
    serialStatus: SerialStatus;
  };
  manga?: {
    urls: Array<string>;
  };
  novel?: {
    url?: string;
    urlMap?: Record<string, string>;
  };
  chapters: Array<WorkDetailChapterItem>;
}

export type WorkListReq = z.infer<typeof WorkListReq>;

export const RecommendReq = z.object({
  id: z.coerce.number(),
  limit: z.coerce.number().optional().default(4),
});
