import type { AnalyticsEventRequest, WorkEventRequest } from '#shared/dto/web/analyticsEvent';
import {
  findEnabledChapter,
  findEnabledWorkId,
  insertAnalyticsEvent,
} from '~/server/repository/analyticsEvent';
import type { AnalyticsEventInsert } from '~/server/repository/analyticsEvent';
import { DATA_NOT_EXISTS } from '~/server/types/business_exception';

const workEventType = {
  detail: 'work_detail_view',
  chapter: 'chapter_view',
  chapter_complete: 'chapter_complete',
} as const;

export const recordAnalyticsEvent = async (
  event: AnalyticsEventRequest,
  receivedAt = new Date(),
) => {
  await insertAnalyticsEvent(await toAnalyticsEvent(event), receivedAt);
};

const toAnalyticsEvent = async (event: AnalyticsEventRequest): Promise<AnalyticsEventInsert> => {
  if (event.kind === 'custom') {
    return {
      eventId: event.eventId,
      eventType: event.eventCode,
      workId: null,
      chapterId: null,
      readingAttemptId: null,
      readingSessionId: null,
      properties: event.properties ?? {},
    };
  }

  const target = await resolveWorkTarget(event);
  return {
    eventId: event.eventId,
    eventType: workEventType[event.kind],
    workId: target.workId,
    chapterId: target.chapterId,
    readingAttemptId: event.readingAttemptId ?? null,
    readingSessionId: event.readingSessionId ?? null,
    properties: event.properties ?? {},
  };
};

const resolveWorkTarget = async (event: WorkEventRequest) => {
  if (event.kind === 'detail') {
    const workId = await findEnabledWorkId(event.id);
    if (workId === null) throw new DATA_NOT_EXISTS();
    return { workId, chapterId: null };
  }

  const chapter = await findEnabledChapter(event.id);
  if (!chapter) throw new DATA_NOT_EXISTS();
  return { workId: chapter.work_id, chapterId: chapter.id };
};
