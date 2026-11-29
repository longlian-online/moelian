import { z } from 'zod';

import { PageRequestSchema } from '#shared/dto';

const characterCount = (value: string) => {
  let count = 0;
  for (const _character of value) count++;
  return count;
};

const isStorableText = (value: string) => !value.includes('\0');

export const FeedbackSubmitReq = z.strictObject({
  content: z
    .string()
    .trim()
    .refine((value) => characterCount(value) >= 5, '意见至少需要 5 个字符')
    .refine((value) => characterCount(value) <= 1000, '意见不能超过 1000 个字符')
    .refine(isStorableText, '意见包含不支持的字符'),
  contact: z
    .string()
    .trim()
    .refine((value) => characterCount(value) <= 50, '联系方式不能超过 50 个字符')
    .refine(isStorableText, '联系方式包含不支持的字符')
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
});
export type FeedbackSubmitReq = z.output<typeof FeedbackSubmitReq>;

export const FeedbackListQuery = PageRequestSchema.extend({
  page: PageRequestSchema.shape.page.int().max(2_147_483_647).default(1),
  limit: PageRequestSchema.shape.limit.int().default(20),
});
export type FeedbackListQuery = z.infer<typeof FeedbackListQuery>;

export interface FeedbackListItem {
  id: number;
  content: string;
  contact: string | null;
  createdAt: string;
}
