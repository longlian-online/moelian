import { z } from 'zod';

import { ContentType, type LengthType, type SerialStatus } from '_db';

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

export const WorkListReq = z.object({
  page: WebPage,
  type: z.enum(ContentType),
  key: z.string().max(100).optional(),
  tags: z.preprocess((val) => {
    if (!val) return undefined;
    return Array.isArray(val) ? val : [val];
  }, z.array(z.string()).optional()),
  tagMatchMode: TagMatchMode.optional(),
  sortType: z.enum(['UPDATE', 'PUBLISH']).optional().default('UPDATE'),
});
export type SortType = 'UPDATE' | 'PUBLISH';
/**
 * lastXXX 相关字段可能为null, 因为该作品可能还没上传章节
 */
export type WorkListRes = {
  total: number;
  list: {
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
    tags: string[];
    type: ContentType;
  }[];
};

/**
 * lastXXX 相关字段可能为null, 因为该作品可能还没上传章节
 */
export type WorkDetailRes = {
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
  chapterList: WorkDetailChapterItem[];
  tags: string[];
};

export type WorkDetailChapterItem = {
  id: number;
  title: string;
  no: number;
};

/**
 * manga 和 novel 是否为空需要根据 type 定
 *
 */
export type WorkContentRes = {
  chapterId: number;
  type: ContentType;
  work: {
    id: number;
    title: string;
    author: string;
  };
  manga?: {
    urls: string[];
  };
  novel?: {
    url?: string;
    urlMap?: Record<string, string>;
  };
  chapters: WorkDetailChapterItem[];
};

export type WorkListReq = z.infer<typeof WorkListReq>;

export const RecommendReq = z.object({
  id: z.coerce.number(),
  limit: z.coerce.number().optional().default(4),
});
