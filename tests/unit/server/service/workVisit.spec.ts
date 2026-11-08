import { expect, test, vi } from 'vitest';
import {
	AnalyticsEventRequest,
	WorkVisitRequest,
} from '#shared/dto/web/workVisit';
import { recordAnalyticsEvent } from '~/server/service/workVisit';
import {
	insertCustomEvent,
	insertWorkVisit,
} from '~/server/repository/workVisit';

vi.mock('~/server/repository/workVisit', () => ({
	insertCustomEvent: vi.fn(),
	insertWorkVisit: vi.fn(),
}));

const visit = {
	kind: 'chapter' as const,
	id: 8,
	visitId: 'b937666f-41fb-49ac-815a-acf0ef47c53f',
	properties: { categoryId: 3 },
};

test('保留原始事件时间和上报维度，不提前按日期聚合', async () => {
	const receivedAt = new Date('2026-11-08T15:59:59.123Z');
	await recordAnalyticsEvent(WorkVisitRequest.parse(visit), receivedAt);
	expect(insertWorkVisit).toHaveBeenCalledWith(visit, receivedAt);
});

test('拒绝嵌套对象及超量的扩展字段', () => {
	expect(
		WorkVisitRequest.safeParse({
			...visit,
			properties: { category: { id: 3 } },
		}).success,
	).toBe(false);
	const properties = Object.fromEntries(
		Array.from({ length: 17 }, (_, i) => [`field${i}`, i]),
	);
	expect(WorkVisitRequest.safeParse({ ...visit, properties }).success).toBe(
		false,
	);
});

test('接受前端新增的通用事件编码，并原样保留上报维度', async () => {
	const event = {
		kind: 'custom',
		eventId: visit.visitId,
		eventCode: 'moelian.mypage_btn_show',
		properties: { categoryId: 3 },
	};
	const receivedAt = new Date('2026-11-08T15:59:59.123Z');
	await recordAnalyticsEvent(AnalyticsEventRequest.parse(event), receivedAt);
	expect(insertCustomEvent).toHaveBeenCalledWith(event, receivedAt);
});

test('通用入口保留作品访问验证，并拒绝冒用作品访问事件编码', async () => {
	const receivedAt = new Date('2026-11-08T15:59:59.123Z');
	await recordAnalyticsEvent(AnalyticsEventRequest.parse(visit), receivedAt);
	expect(insertWorkVisit).toHaveBeenCalledWith(visit, receivedAt);
	expect(
		AnalyticsEventRequest.safeParse({
			kind: 'custom',
			eventId: visit.visitId,
			eventCode: 'chapter_view',
		}).success,
	).toBe(false);
});

test('通用事件只接受 moelian 前缀', () => {
	expect(
		AnalyticsEventRequest.safeParse({
			kind: 'custom',
			eventId: visit.visitId,
			eventCode: '333.1065.charity_95activity.mypage_btn.show',
		}).success,
	).toBe(false);
});

test('章节完成事件必须携带可与进入事件关联的尝试和会话 ID', () => {
	const attempt = {
		readingAttemptId: '29a4d639-cc53-44ab-9ebc-ef813629d627',
		readingSessionId: 'a2398381-8c8c-4682-a32c-f2a147198b2f',
	};
	const entered = WorkVisitRequest.parse({ ...visit, ...attempt });
	const completed = WorkVisitRequest.parse({
		...visit,
		...attempt,
		kind: 'chapter_complete',
	});
	expect(completed.readingAttemptId).toBe(entered.readingAttemptId);
	expect(completed.readingSessionId).toBe(entered.readingSessionId);
	expect(
		WorkVisitRequest.safeParse({ ...visit, kind: 'chapter_complete' }).success,
	).toBe(false);
});

test('网站停留只接收访问 UUID 和正数毫秒时长', () => {
	const event = {
		kind: 'custom',
		eventId: visit.visitId,
		eventCode: 'moelian.site_stay',
		properties: {
			siteVisitId: '29a4d639-cc53-44ab-9ebc-ef813629d627',
			durationMs: 3200,
		},
	};
	expect(AnalyticsEventRequest.parse(event)).toEqual(event);
	expect(
		AnalyticsEventRequest.safeParse({ ...event, properties: { durationMs: 0 } })
			.success,
	).toBe(false);
});
