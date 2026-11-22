import { beforeEach, expect, test, vi } from 'vitest';

import { AnalyticsEventRequest, WorkEventRequest } from '#shared/dto/web/analyticsEvent';
import {
  findEnabledChapter,
  findEnabledWorkId,
  insertAnalyticsEvent,
} from '~/server/repository/analyticsEvent';
import { recordAnalyticsEvent } from '~/server/service/analyticsEvent';
import { DATA_NOT_EXISTS } from '~/server/types/business_exception';

vi.mock('~/server/repository/analyticsEvent', () => ({
  insertAnalyticsEvent: vi.fn<typeof insertAnalyticsEvent>(),
  findEnabledWorkId: vi.fn<typeof findEnabledWorkId>(),
  findEnabledChapter: vi.fn<typeof findEnabledChapter>(),
}));

const visit = {
  kind: 'chapter' as const,
  id: 8,
  eventId: 'b937666f-41fb-49ac-815a-acf0ef47c53f',
  properties: { categoryId: 3 },
};

beforeEach(() => {
  vi.clearAllMocks();
});

test('保留原始事件时间和上报维度，不提前按日期聚合', async () => {
  vi.mocked(findEnabledChapter).mockResolvedValue({ id: 8, work_id: 3 });
  const receivedAt = new Date('2026-11-08T15:59:59.123Z');
  await recordAnalyticsEvent(WorkEventRequest.parse(visit), receivedAt);
  expect(insertAnalyticsEvent).toHaveBeenCalledWith(
    {
      eventId: visit.eventId,
      eventType: 'chapter_view',
      workId: 3,
      chapterId: 8,
      readingAttemptId: null,
      readingSessionId: null,
      properties: { categoryId: 3 },
    },
    receivedAt,
  );
});

test('拒绝嵌套对象及超量的扩展字段', () => {
  expect(
    WorkEventRequest.safeParse({
      ...visit,
      properties: { category: { id: 3 } },
    }).success,
  ).toBe(false);
  const properties = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`field${i}`, i]));
  expect(WorkEventRequest.safeParse({ ...visit, properties }).success).toBe(false);
});

test('接受前端新增的通用事件编码，并原样保留上报维度', async () => {
  const event = {
    kind: 'custom' as const,
    eventId: visit.eventId,
    eventCode: 'moelian.mypage_btn_show',
    properties: { categoryId: 3 },
  };
  const receivedAt = new Date('2026-11-08T15:59:59.123Z');
  await recordAnalyticsEvent(AnalyticsEventRequest.parse(event), receivedAt);
  expect(insertAnalyticsEvent).toHaveBeenCalledWith(
    {
      eventId: event.eventId,
      eventType: event.eventCode,
      workId: null,
      chapterId: null,
      readingAttemptId: null,
      readingSessionId: null,
      properties: { categoryId: 3 },
    },
    receivedAt,
  );
  expect(findEnabledWorkId).not.toHaveBeenCalled();
  expect(findEnabledChapter).not.toHaveBeenCalled();
});

test('作品事件在入口校验目标，并拒绝冒用作品事件编码', async () => {
  vi.mocked(findEnabledChapter).mockResolvedValue({ id: 8, work_id: 3 });
  const receivedAt = new Date('2026-11-08T15:59:59.123Z');
  await recordAnalyticsEvent(AnalyticsEventRequest.parse(visit), receivedAt);
  expect(insertAnalyticsEvent).toHaveBeenCalledWith(
    expect.objectContaining({ eventType: 'chapter_view', workId: 3 }),
    receivedAt,
  );
  expect(
    AnalyticsEventRequest.safeParse({
      kind: 'custom',
      eventId: visit.eventId,
      eventCode: 'chapter_view',
    }).success,
  ).toBe(false);
});

test('通用事件只接受 moelian 前缀', () => {
  expect(
    AnalyticsEventRequest.safeParse({
      kind: 'custom',
      eventId: visit.eventId,
      eventCode: '333.1065.charity_95activity.mypage_btn.show',
    }).success,
  ).toBe(false);
});

test('章节完成事件必须携带可与进入事件关联的尝试和会话 ID', async () => {
  const attempt = {
    readingAttemptId: '29a4d639-cc53-44ab-9ebc-ef813629d627',
    readingSessionId: 'a2398381-8c8c-4682-a32c-f2a147198b2f',
  };
  const entered = WorkEventRequest.parse({ ...visit, ...attempt });
  const completed = WorkEventRequest.parse({
    ...visit,
    ...attempt,
    kind: 'chapter_complete',
  });
  expect(completed.readingAttemptId).toBe(entered.readingAttemptId);
  expect(completed.readingSessionId).toBe(entered.readingSessionId);
  expect(WorkEventRequest.safeParse({ ...visit, kind: 'chapter_complete' }).success).toBe(false);

  vi.mocked(findEnabledChapter).mockResolvedValue({ id: 8, work_id: 3 });
  const receivedAt = new Date('2026-11-08T15:59:59.123Z');
  await recordAnalyticsEvent(completed, receivedAt);
  expect(insertAnalyticsEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      eventType: 'chapter_complete',
      readingAttemptId: attempt.readingAttemptId,
      readingSessionId: attempt.readingSessionId,
    }),
    receivedAt,
  );
});

test('网站停留只接收访问 UUID 和正数毫秒时长', () => {
  const event = {
    kind: 'custom' as const,
    eventId: visit.eventId,
    eventCode: 'moelian.site_stay',
    properties: {
      siteVisitId: '29a4d639-cc53-44ab-9ebc-ef813629d627',
      durationMs: 3200,
    },
  };
  expect(AnalyticsEventRequest.parse(event)).toEqual(event);
  expect(AnalyticsEventRequest.safeParse({ ...event, properties: { durationMs: 0 } }).success).toBe(
    false,
  );
});

test('详情事件校验作品后再写入，不可用目标不入库', async () => {
  vi.mocked(findEnabledWorkId).mockResolvedValue(4);
  const receivedAt = new Date('2026-11-08T15:59:59.123Z');
  const detail = { ...visit, kind: 'detail' as const, id: 4 };
  await recordAnalyticsEvent(WorkEventRequest.parse(detail), receivedAt);
  expect(insertAnalyticsEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      eventType: 'work_detail_view',
      workId: 4,
      chapterId: null,
    }),
    receivedAt,
  );
  expect(findEnabledChapter).not.toHaveBeenCalled();

  vi.mocked(findEnabledWorkId).mockResolvedValue(null);
  await expect(recordAnalyticsEvent(WorkEventRequest.parse(detail), receivedAt)).rejects.toThrow(
    DATA_NOT_EXISTS,
  );
  expect(insertAnalyticsEvent).toHaveBeenCalledTimes(1);
});

test('搜索事件保存去掉首尾空白的关键词', async () => {
  const event = {
    kind: 'custom' as const,
    eventId: visit.eventId,
    eventCode: 'moelian.search_submit',
    properties: { keyword: '  百合 漫画  ' },
  };
  const receivedAt = new Date('2026-11-08T15:59:59.123Z');
  await recordAnalyticsEvent(AnalyticsEventRequest.parse(event), receivedAt);
  expect(insertAnalyticsEvent).toHaveBeenCalledWith(
    {
      eventId: event.eventId,
      eventType: 'moelian.search_submit',
      workId: null,
      chapterId: null,
      readingAttemptId: null,
      readingSessionId: null,
      properties: { keyword: '百合 漫画' },
    },
    receivedAt,
  );
});

test.each([
  undefined,
  { keyword: '  ' },
  { keyword: '字'.repeat(101) },
  { keyword: 42 },
  { other: true },
])('拒绝无有效关键词的搜索事件 %j', (properties) => {
  expect(
    AnalyticsEventRequest.safeParse({
      kind: 'custom',
      eventId: visit.eventId,
      eventCode: 'moelian.search_submit',
      properties,
    }).success,
  ).toBe(false);
});
