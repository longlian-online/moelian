import { Inject, Injectable } from '@nestjs/common';

import type {
  PublicAnalyticsEventBody,
  PublicWorkAnalyticsEventBody,
} from '@moelian/contracts/public';
import type { DbClient, Prisma } from '@moelian/db';
import { Status } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { AppError } from '../../infra/errors/app-error.ts';

const WORK_EVENT_TYPE = {
  detail: 'work_detail_view',
  chapter: 'chapter_view',
  chapter_complete: 'chapter_complete',
} as const;

const ENABLED_CHAPTER_SELECT = {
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
    if (event.kind === 'custom') {
      return {
        event_id: event.eventId,
        event_type: event.eventCode,
        work_id: null,
        chapter_id: null,
        reading_attempt_id: null,
        reading_session_id: null,
        properties: event.properties ?? {},
        received_at: receivedAt,
      };
    }

    const target = await this.resolveWorkTarget(event);
    return {
      event_id: event.eventId,
      event_type: WORK_EVENT_TYPE[event.kind],
      work_id: target.workId,
      chapter_id: target.chapterId,
      reading_attempt_id: event.readingAttemptId ?? null,
      reading_session_id: event.readingSessionId ?? null,
      properties: event.properties ?? {},
      received_at: receivedAt,
    };
  }

  private async resolveWorkTarget(
    event: PublicWorkAnalyticsEventBody,
  ): Promise<{ readonly workId: number; readonly chapterId: number | null }> {
    if (event.kind === 'detail') {
      const work = await this.db.work.findFirst({
        where: { id: event.id, status: Status.Enable, deleted_at: null },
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
        status: Status.Enable,
        deleted_at: null,
        Work: { status: Status.Enable, deleted_at: null },
      },
      select: ENABLED_CHAPTER_SELECT,
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    return { workId: chapter.work_id, chapterId: chapter.id };
  }
}
