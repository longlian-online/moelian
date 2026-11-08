import { z } from 'zod';

// 扩展维度只接受数字 ID、数值和开关，避免保存自由文本。
const WorkVisitProperties = z
	.record(
		z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/),
		z.union([z.number(), z.boolean()]),
	)
	.refine(
		(properties) => Object.keys(properties).length <= 16,
		'扩展字段最多 16 个',
	);

export const WorkVisitRequest = z
	.object({
		visitId: z.uuid(),
		kind: z.enum(['detail', 'chapter', 'chapter_complete']),
		id: z.number().int().positive().max(2147483647),
		properties: WorkVisitProperties.optional(),
		readingAttemptId: z.uuid().optional(),
		readingSessionId: z.uuid().optional(),
	})
	.refine(({ kind, readingAttemptId, readingSessionId }) => {
		if (kind === 'chapter_complete')
			return Boolean(readingAttemptId && readingSessionId);
		if (kind === 'detail') return !readingAttemptId && !readingSessionId;
		return Boolean(readingAttemptId) === Boolean(readingSessionId);
	}, '章节读完必须关联阅读尝试和会话');

export type WorkVisitRequest = z.infer<typeof WorkVisitRequest>;

const CustomAnalyticsEventBase = z.object({
	kind: z.literal('custom'),
	eventId: z.uuid(),
});

const CustomAnalyticsEventRequest = z.union([
	CustomAnalyticsEventBase.extend({
		eventCode: z
			.string()
			.max(120)
			.regex(/^moelian\.[a-z0-9_]+$/)
			.refine((code) => code !== 'moelian.site_stay'),
		properties: WorkVisitProperties.optional(),
	}),
	CustomAnalyticsEventBase.extend({
		eventCode: z.literal('moelian.site_stay'),
		properties: z.strictObject({
			siteVisitId: z.uuid(),
			durationMs: z.number().int().positive(),
		}),
	}),
]);

export const AnalyticsEventRequest = z.union([
	WorkVisitRequest,
	CustomAnalyticsEventRequest,
]);

export type CustomAnalyticsEventRequest = z.infer<
	typeof CustomAnalyticsEventRequest
>;
export type AnalyticsEventRequest = z.infer<typeof AnalyticsEventRequest>;
