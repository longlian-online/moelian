import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import {
  WORK_ANALYTICS_EVENT_TYPES,
  WORK_SCOPED_CUSTOM_ANALYTICS_EVENT_CODES,
} from '@moelian/contracts/public';
import type {
  PublicAnalyticsEventBody,
  PublicWorkAnalyticsEventBody,
} from '@moelian/contracts/public';
import type { DbClient, Prisma } from '@moelian/db';
import { PublishStatus } from '@moelian/db';

const WORK_SCOPED_CUSTOM_EVENT_CODE_SET: ReadonlySet<string> = new Set(
  WORK_SCOPED_CUSTOM_ANALYTICS_EVENT_CODES,
);

const PUBLISHED_CHAPTER_SELECT = {
  id: true,
  work_id: true,
} satisfies Prisma.ChapterSelect;

@Injectable()
export class AnalyticsIngestService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async recordEvent(event: PublicAnalyticsEventBody, receivedAt = new Date()): Promise<void> {
    const existing = await this.db.analyticsEvent.findFirst({
      where: { event_id: event.eventId },
      select: { id: true },
    });
    if (existing !== null) {
      return;
    }

    const data = await this.toCreateInput(event, receivedAt);
    await this.db.analyticsEvent.create({ data });
  }

  private async toCreateInput(
    event: PublicAnalyticsEventBody,
    receivedAt: Date,
  ): Promise<Prisma.AnalyticsEventCreateInput> {
    const visitId = event.visitId ?? null;
    const visitorId = event.visitorId ?? null;

    if (event.kind === 'custom') {
      const hasWorkScope = WORK_SCOPED_CUSTOM_EVENT_CODE_SET.has(event.eventCode);
      const workId = hasWorkScope && 'workId' in event ? (event.workId ?? null) : null;
      const chapterId = hasWorkScope && 'chapterId' in event ? (event.chapterId ?? null) : null;
      return {
        event_id: event.eventId,
        event_type: event.eventCode,
        visit_id: visitId,
        visitor_id: visitorId,
        work_id: workId,
        chapter_id: chapterId,
        reading_attempt_id: null,
        reading_session_id: null,
        properties: event.properties ?? {},
        received_at: receivedAt,
      };
    }

    const target = await this.resolveWorkTarget(event);
    return {
      event_id: event.eventId,
      event_type: WORK_ANALYTICS_EVENT_TYPES[event.kind],
      visit_id: visitId,
      visitor_id: visitorId,
      work_id: target.workId,
      chapter_id: target.chapterId,
      reading_attempt_id: event.kind === 'detail' ? null : (event.readingAttemptId ?? null),
      reading_session_id: event.kind === 'detail' ? null : (event.readingSessionId ?? null),
      properties: event.properties ?? {},
      received_at: receivedAt,
    };
  }

  private async resolveWorkTarget(
    event: PublicWorkAnalyticsEventBody,
  ): Promise<{ workId: number; chapterId: number | null }> {
    if (event.kind === 'detail') {
      const work = await this.db.work.findFirst({
        where: { id: event.id, status: PublishStatus.Published, deleted_at: null },
        select: { id: true },
      });
      if (!work) {
        throw new AppError('NOT_FOUND');
      }
      return { workId: work.id, chapterId: null };
    }

    const chapter = await this.db.chapter.findFirst({
      where: {
        id: event.id,
        status: PublishStatus.Published,
        deleted_at: null,
        work: { status: PublishStatus.Published, deleted_at: null },
      },
      select: PUBLISHED_CHAPTER_SELECT,
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    return { workId: chapter.work_id, chapterId: chapter.id };
  }
}
