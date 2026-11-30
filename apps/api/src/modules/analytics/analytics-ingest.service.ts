import { Injectable } from '@nestjs/common';

import type {
  PublicAnalyticsEventBody,
  PublicWorkAnalyticsEventBody,
} from '@moelian/contracts/public';

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { AnalyticsRepository } from './analytics.repository.ts';
import type { AnalyticsEventInsert } from './analytics.repository.ts';

const WORK_EVENT_TYPE = {
  detail: 'work_detail_view',
  chapter: 'chapter_view',
  chapter_complete: 'chapter_complete',
} as const;

@Injectable()
export class AnalyticsIngestService {
  constructor(private readonly repository: AnalyticsRepository) {}

  async recordEvent(event: PublicAnalyticsEventBody, receivedAt = new Date()): Promise<void> {
    if (await this.repository.existsEventById(event.eventId)) {
      return;
    }

    const row = await this.toAnalyticsEvent(event);
    await this.repository.insertEvent(row, receivedAt);
  }

  private async toAnalyticsEvent(event: PublicAnalyticsEventBody): Promise<AnalyticsEventInsert> {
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

    const target = await this.resolveWorkTarget(event);
    return {
      eventId: event.eventId,
      eventType: WORK_EVENT_TYPE[event.kind],
      workId: target.workId,
      chapterId: target.chapterId,
      readingAttemptId: event.readingAttemptId ?? null,
      readingSessionId: event.readingSessionId ?? null,
      properties: event.properties ?? {},
    };
  }

  private async resolveWorkTarget(
    event: PublicWorkAnalyticsEventBody,
  ): Promise<{ readonly workId: number; readonly chapterId: number | null }> {
    if (event.kind === 'detail') {
      const workId = await this.repository.findEnabledWorkId(event.id);
      if (workId === null) {
        throw new AppDomainError('NOT_FOUND');
      }
      return { workId, chapterId: null };
    }

    const chapter = await this.repository.findEnabledChapter(event.id);
    if (!chapter) {
      throw new AppDomainError('NOT_FOUND');
    }
    return { workId: chapter.work_id, chapterId: chapter.id };
  }
}
