import { z } from 'zod';

import { ContentType, LengthType, SerialStatus, Status } from '~~/generated/prisma/browser';
import type { Work } from '~~/generated/prisma/browser';

import { PageRequestSchema } from '..';

export const WorkCreateReq = z.object({
  title: z.string().min(1, '标题不能为空').max(64, '标题最多64个字符'),
  typeId: z.number().min(1, '类型不能为空').optional(),
  contentType: z.enum(ContentType, '作品类型不能为空'),
  author: z.string().min(1, '作者不能为空').max(32, '作者名最多32个字符'),
  group: z
    .string()
    .trim()
    .max(32, '汉化组名最多32个字符')
    .transform((value) => value || null)
    .nullable()
    .optional(),
  description: z.string().min(1, '描述不能为空').max(512, '描述最多512个字符'),
  lengthType: z.enum(LengthType, '长度类型不能为空'),
});

export interface WorkCreateRes {
  id: number;
  bizNo: string;
}

export const WorkPutReq = z.object({
  ...WorkCreateReq.shape,
  serialStatus: z.enum(SerialStatus),
});

export const WorkCoverPatchReq = z.object({
  coverId: z.number().min(1, '封面错误'),
});

export const WorkStatusPatchReq = z.object({
  status: z.enum(Status),
});

export const WorkAdminSortKey = z.enum(['id', 'title', 'content_type', 'author', 'bound']);

export const WorkAdminListReq = z.strictObject({
  id: z.coerce.number().min(1).optional(),
  contentType: z.enum(ContentType).optional(),
  lengthType: z.enum(LengthType).optional(),
  status: z.enum(Status).optional(),
  typeId: z.coerce.number().min(1).optional(),
  serialStatus: z.enum(SerialStatus).optional(),
  author: z.string().min(1).max(32, '作者名最多32个字符').optional(),
  title: z.string().min(1, '标题不能为空').max(64, '标题最多64个字符').optional(),
  tags: z.preprocess((val) => {
    if (!val) return undefined;
    if (Array.isArray(val)) {
      const items: ReadonlyArray<unknown> = val;
      return items;
    }
    return [val];
  }, z.array(z.string()).optional()),
  sortBy: WorkAdminSortKey.optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  boundToTagId: z.coerce.number().int().positive().optional(),
  boundToTag: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  ...PageRequestSchema.shape,
});

export type WorkAdminListReq = z.infer<typeof WorkAdminListReq>;
export type WorkAdminSortKey = z.infer<typeof WorkAdminSortKey>;

export type WorkAdminListItem = Pick<
  Work,
  | 'id'
  | 'created_at'
  | 'author'
  | 'content_type'
  | 'length_type'
  | 'serial_status'
  | 'title'
  | 'status'
  | 'description'
  | 'biz_no'
> & {
  group: string | null;
  viewCount?: number;
  chapterViewCount?: number;
  cover: string;
  tags: Array<string>;
};
export interface WorkAdminListRes {
  list: Array<WorkAdminListItem>;
  total: number;
}

export const WorkUpdateTagsReq = z.object({
  tag_ids: z.array(z.coerce.number().positive('标签ID必须为正整数')),
});
export type WorkCreateReq = z.infer<typeof WorkCreateReq>;
export type WorkPutReq = z.infer<typeof WorkPutReq>;
export type WorkCoverPatchReq = z.infer<typeof WorkCoverPatchReq>;
