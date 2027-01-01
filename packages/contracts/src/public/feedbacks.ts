import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { rateLimit } from '../rate-limit-meta.ts';

const countUnicodeChars = (value: string): number => {
  let count = 0;
  for (const _char of value) {
    count += 1;
  }
  return count;
};

const isStorableText = (value: string): boolean => !value.includes('\0');

export const PublicFeedbackSubmitBodySchema = z.strictObject({
  content: z
    .string()
    .trim()
    .refine((value) => countUnicodeChars(value) >= 5, '意见至少需要 5 个字符')
    .refine((value) => countUnicodeChars(value) <= 1000, '意见不能超过 1000 个字符')
    .refine(isStorableText, '意见包含不支持的字符'),
  contact: z
    .string()
    .trim()
    .refine((value) => countUnicodeChars(value) <= 50, '联系方式不能超过 50 个字符')
    .refine(isStorableText, '联系方式包含不支持的字符')
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
});
export type PublicFeedbackSubmitBody = z.output<typeof PublicFeedbackSubmitBodySchema>;

const submit = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/public/feedbacks',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '提交读者意见反馈',
      tags: ['Public / Feedbacks'],
    }),
    bodyLimit({ maxBytes: 16 * 1024 }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 600, maxRequests: 3, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .input(
    z.object({
      body: PublicFeedbackSubmitBodySchema,
    }),
  )
  .output(z.void());

export const publicFeedbacksContract = {
  submit,
};
