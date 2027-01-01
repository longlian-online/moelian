import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { PositiveIntIdSchema, RecommendationAttributionSchema } from '../common/index.ts';
import { rateLimit } from '../rate-limit-meta.ts';

const PROPERTY_KEY_PATTERN = /^[a-z]\w{0,31}$/i;
const CUSTOM_EVENT_CODE_PATTERN = /^moelian\.[a-z0-9_]+$/;
export const ANALYTICS_EVENT_BATCH_MAX_SIZE = 100;

export const WORK_ANALYTICS_EVENT_TYPES = {
  detail: 'work_detail_view',
  chapter: 'chapter_view',
  chapter_complete: 'chapter_complete',
} as const;
export const WORK_ANALYTICS_EVENT_TYPE_LIST = [
  WORK_ANALYTICS_EVENT_TYPES.detail,
  WORK_ANALYTICS_EVENT_TYPES.chapter,
  WORK_ANALYTICS_EVENT_TYPES.chapter_complete,
] as const;

export const CUSTOM_ANALYTICS_EVENT_CODES = {
  searchSubmit: 'moelian.search_submit',
  workShareClick: 'moelian.work_share_click',
  novelQuoteShareClick: 'moelian.novel_quote_share_click',
  recImpression: 'moelian.rec_impression',
  recClick: 'moelian.rec_click',
} as const;

export const RECOMMENDATION_ANALYTICS_EVENT_CODES = [
  CUSTOM_ANALYTICS_EVENT_CODES.recImpression,
  CUSTOM_ANALYTICS_EVENT_CODES.recClick,
] as const;

export const SHARE_ANALYTICS_EVENT_CODES = [
  CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
  CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick,
] as const;

const SPECIAL_CUSTOM_EVENT_CODES: ReadonlySet<string> = new Set(
  Object.values(CUSTOM_ANALYTICS_EVENT_CODES),
);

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
    attribution: RecommendationAttributionSchema.optional(),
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
      .refine((code) => !SPECIAL_CUSTOM_EVENT_CODES.has(code)),
    properties: AnalyticsEventPropertiesSchema.optional(),
  }),
  CustomEventBaseSchema.extend({
    eventCode: z.enum(SHARE_ANALYTICS_EVENT_CODES),
    workId: PositiveIntIdSchema.optional(),
    chapterId: PositiveIntIdSchema.optional(),
    properties: AnalyticsEventPropertiesSchema.optional(),
  }),
  CustomEventBaseSchema.extend({
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit),
    properties: z.strictObject({
      keyword: z.string().trim().min(1).max(100),
    }),
  }),
  CustomEventBaseSchema.extend({
    eventCode: z.enum(RECOMMENDATION_ANALYTICS_EVENT_CODES),
    workId: PositiveIntIdSchema,
    properties: RecommendationAttributionSchema,
  }),
]);
export type PublicCustomAnalyticsEventBody = z.infer<typeof PublicCustomAnalyticsEventBodySchema>;

export const PublicAnalyticsEventBodySchema = z.union([
  PublicWorkAnalyticsEventBodySchema,
  PublicCustomAnalyticsEventBodySchema,
]);
export type PublicAnalyticsEventBody = z.infer<typeof PublicAnalyticsEventBodySchema>;

export const PublicAnalyticsEventBatchBodySchema = z.object({
  events: z.array(PublicAnalyticsEventBodySchema).min(1).max(ANALYTICS_EVENT_BATCH_MAX_SIZE),
});
export type PublicAnalyticsEventBatchBody = z.infer<typeof PublicAnalyticsEventBatchBodySchema>;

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
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 60, maxRequests: 120, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .input(
    z.object({
      body: PublicAnalyticsEventBodySchema,
    }),
  )
  .output(z.void());

const recordBatch = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/public/analytics/events/batch',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '批量上报匿名阅读与站内行为埋点事件',
      tags: ['Public / Analytics'],
    }),
    bodyLimit({ maxBytes: 256 * 1024 }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 60, maxRequests: 60, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .input(
    z.object({
      body: PublicAnalyticsEventBatchBodySchema,
    }),
  )
  .output(z.void());

export const publicAnalyticsContract = {
  record,
  recordBatch,
};
