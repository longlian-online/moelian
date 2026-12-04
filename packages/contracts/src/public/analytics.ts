import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { PositiveIntIdSchema } from '../common/index.ts';

const PROPERTY_KEY_PATTERN = /^[a-z]\w{0,31}$/i;
const CUSTOM_EVENT_CODE_PATTERN = /^moelian\.[a-z0-9_]+$/;

// 扩展维度只接受数字 ID、数值和开关，避免保存自由文本。
export const AnalyticsEventPropertiesSchema = z
  .record(z.string().regex(PROPERTY_KEY_PATTERN), z.union([z.number(), z.boolean()]))
  .refine((properties) => Object.keys(properties).length <= 16, '扩展字段最多 16 个');

export const PublicWorkAnalyticsEventBodySchema = z
  .object({
    eventId: z.uuid(),
    kind: z.enum(['detail', 'chapter', 'chapter_complete']),
    id: PositiveIntIdSchema,
    properties: AnalyticsEventPropertiesSchema.optional(),
    readingAttemptId: z.uuid().optional(),
    readingSessionId: z.uuid().optional(),
  })
  .refine(({ kind, readingAttemptId, readingSessionId }) => {
    if (kind === 'chapter_complete') return Boolean(readingAttemptId && readingSessionId);
    if (kind === 'detail') return !readingAttemptId && !readingSessionId;
    return Boolean(readingAttemptId) === Boolean(readingSessionId);
  }, '章节读完必须关联阅读尝试和会话');
export type PublicWorkAnalyticsEventBody = z.infer<typeof PublicWorkAnalyticsEventBodySchema>;

const CustomEventBaseSchema = z.object({
  kind: z.literal('custom'),
  eventId: z.uuid(),
});

export const PublicCustomAnalyticsEventBodySchema = z.union([
  CustomEventBaseSchema.extend({
    eventCode: z
      .string()
      .max(120)
      .regex(CUSTOM_EVENT_CODE_PATTERN)
      .refine((code) => code !== 'moelian.site_stay' && code !== 'moelian.search_submit'),
    properties: AnalyticsEventPropertiesSchema.optional(),
  }),
  CustomEventBaseSchema.extend({
    eventCode: z.literal('moelian.site_stay'),
    properties: z.strictObject({
      siteVisitId: z.uuid(),
      durationMs: z.number().int().positive(),
    }),
  }),
  CustomEventBaseSchema.extend({
    eventCode: z.literal('moelian.search_submit'),
    properties: z.strictObject({
      keyword: z.string().trim().min(1).max(100),
    }),
  }),
]);
export type PublicCustomAnalyticsEventBody = z.infer<typeof PublicCustomAnalyticsEventBodySchema>;

export const PublicAnalyticsEventBodySchema = z.union([
  PublicWorkAnalyticsEventBodySchema,
  PublicCustomAnalyticsEventBodySchema,
]);
export type PublicAnalyticsEventBody = z.infer<typeof PublicAnalyticsEventBodySchema>;

const record = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/public/analytics/events',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '上报匿名阅读与站内行为埋点事件',
      tags: ['Public / Analytics'],
    }),
    bodyLimit({ maxBytes: 64 * 1024 }),
  )
  .input(
    z.object({
      body: PublicAnalyticsEventBodySchema,
    }),
  )
  .output(z.void());

export const publicAnalyticsContract = {
  record,
};
