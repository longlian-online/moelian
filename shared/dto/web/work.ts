import { z } from 'zod';

import { ContentType } from '~~/generated/prisma/browser';
import type { LengthType, SerialStatus } from '~~/generated/prisma/browser';

import { WebPage } from '.';

export const WorkDetailParams = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(2147483647)),
});
export type WorkDetailParams = z.infer<typeof WorkDetailParams>;

/**
 * 多标签筛选
 * ANY 表示命中任意一个标签，ALL 表示命中全部标签
 * 未传时由仓储层按 ALL 处理。
 */
export const TagMatchMode = z.enum(['ANY', 'ALL']);
export type TagMatchMode = z.infer<typeof TagMatchMode>;

export const WorkSuggestReq = z.object({
  key: z.string().trim().min(1).max(100),
});
export type WorkSuggestReq = z.infer<typeof WorkSuggestReq>;

interface WorkSuggestion {
  id: number;
  title: string;
  author: string;
  group: string | null;
  coverUrl: string;
  type: ContentType;
}
export type WorkSuggestRes = Array<WorkSuggestion>;

export const PopularWorksReq = z.object({
  type: z.enum(ContentType).optional(),
  excludeId: z.coerce.number().int().positive().max(2147483647).optional(),
  limit: z.coerce.number().int().positive().max(20).optional().default(4),
});
export type PopularWorksReq = z.infer<typeof PopularWorksReq>;

export const WorkListReq = z.object({
  page: WebPage,
  type: z.enum(ContentType).optional(),
  key: z.string().trim().max(100).optional(),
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
/**
 * lastXXX 相关字段可能为null, 因为该作品可能还没上传章节
 */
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

/**
 * lastXXX 相关字段可能为null, 因为该作品可能还没上传章节
 */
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

/**
 * manga 和 novel 是否为空需要根据 type 定
 *
 */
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
