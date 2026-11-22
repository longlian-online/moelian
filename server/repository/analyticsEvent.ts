import { Status } from '_db';

export interface AnalyticsEventInsert {
  eventId: string;
  eventType: string;
  workId: number | null;
  chapterId: number | null;
  readingAttemptId: string | null;
  readingSessionId: string | null;
  properties: Record<string, string | number | boolean>;
}

export async function insertAnalyticsEvent(event: AnalyticsEventInsert, receivedAt: Date) {
  await useDB().analyticsEvent.create({
    data: {
      event_id: event.eventId,
      event_type: event.eventType,
      work_id: event.workId,
      chapter_id: event.chapterId,
      reading_attempt_id: event.readingAttemptId,
      reading_session_id: event.readingSessionId,
      received_at: receivedAt,
      properties: event.properties,
    },
  });
}

/** 仅确认作品仍对读者可见，不承担事件写入。 */
export async function findEnabledWorkId(id: number) {
  const work = await useDB().work.findFirst({
    where: { id, status: Status.Enable, deleted_at: null },
    select: { id: true },
  });
  return work?.id ?? null;
}

/** 章节及其所属作品都必须仍对读者可见。 */
export async function findEnabledChapter(id: number) {
  return useDB().chapter.findFirst({
    where: {
      id,
      status: Status.Enable,
      deleted_at: null,
      Work: { status: Status.Enable, deleted_at: null },
    },
    select: { id: true, work_id: true },
  });
}
