import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { PublishStatus } from '@moelian/contracts/common';
import type {
  PublicAnalyticsEventBody,
  PublicWorkAnalyticsEventBody,
} from '@moelian/contracts/public';
import {
  RECOMMENDATION_ANALYTICS_EVENT_CODES,
  SHARE_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
import type { DbClient, JsonValue, Models, Shape } from '@moelian/db';
import { and, notDeleted } from '@moelian/db';

const SHARE_EVENT_CODE_SET: ReadonlySet<string> = new Set(SHARE_ANALYTICS_EVENT_CODES);
const RECOMMENDATION_EVENT_CODE_SET: ReadonlySet<string> = new Set(
  RECOMMENDATION_ANALYTICS_EVENT_CODES,
);

type AnalyticsEventInsertRow = Shape<Models.public_AnalyticsEvent, { '-': 'id' }>;

/** 匿名阅读与站内行为埋点采集服务：负责单条/批量 `event_id` 幂等去重、已发布实体守卫及明细落库。 */
@Injectable()
export class AnalyticsIngestService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /**
   * 写入单条埋点事件（按 `eventId` 幂等去重）。
   *
   * 作品/章节阅读类事件会校验目标实体处于已发布且未软删状态，不存在或未发布时抛出 `404 NOT_FOUND`。
   */
  async recordEvent(event: PublicAnalyticsEventBody, receivedAt = new Date()): Promise<void> {
    const existing = await this.db.orm.public.AnalyticsEvent.where({ event_id: event.eventId })
      .select('id')
      .first();
    if (existing !== null) {
      return;
    }

    const data = await this.toCreateInput(event, receivedAt);
    await this.db.orm.public.AnalyticsEvent.create(data);
  }

  /**
   * 批量写入埋点事件：批内去重 → 批量查重 → 批量 `createMany` 写入。
   * 作品/章节目标未发布或不存在时静默跳过，避免单条脏数据导致整批有效事件丢失。
   */
  async recordEvents(
    events: ReadonlyArray<PublicAnalyticsEventBody>,
    receivedAt = new Date(),
  ): Promise<void> {
    if (events.length === 0) {
      return;
    }

    // 1. 批内去重（保留首次出现的 eventId）
    const seenEventIds = new Set<string>();
    const uniqueEvents: Array<PublicAnalyticsEventBody> = [];
    for (const event of events) {
      if (seenEventIds.has(event.eventId)) {
        continue;
      }
      seenEventIds.add(event.eventId);
      uniqueEvents.push(event);
    }

    // 2. 批量查重（1 次 SQL 查出已入库的 event_id）
    const uniqueEventIds = uniqueEvents.map((event) => event.eventId);
    const existingRows = await this.db.orm.public.AnalyticsEvent.where((e) =>
      e.event_id.in(uniqueEventIds),
    )
      .select('event_id')
      .all();
    const existingEventIds = new Set(existingRows.map((row) => row.event_id));
    const pendingEvents = uniqueEvents.filter((event) => !existingEventIds.has(event.eventId));
    if (pendingEvents.length === 0) {
      return;
    }

    // 3. 仅在存在作品/章节阅读类事件时批量校验已发布目标（纯 custom 事件 0 次额外查询）
    const { publishedWorkIds, publishedChapterWorkMap } =
      await this.resolveBatchWorkTargets(pendingEvents);

    const rows: Array<AnalyticsEventInsertRow> = [];
    for (const event of pendingEvents) {
      if (event.kind === 'custom') {
        rows.push(this.buildCustomRow(event, receivedAt));
        continue;
      }

      const target = this.matchBatchWorkTarget(event, publishedWorkIds, publishedChapterWorkMap);
      if (target === null) {
        continue;
      }
      rows.push(this.buildWorkRow(event, target, receivedAt));
    }

    if (rows.length === 0) {
      return;
    }

    // 4. 单次批量写入
    await this.db.orm.public.AnalyticsEvent.createAndCount(rows);
  }

  private async toCreateInput(
    event: PublicAnalyticsEventBody,
    receivedAt: Date,
  ): Promise<AnalyticsEventInsertRow> {
    if (event.kind === 'custom') {
      return this.buildCustomRow(event, receivedAt);
    }

    const target = await this.resolveWorkTarget(event);
    return this.buildWorkRow(event, target, receivedAt);
  }

  private buildCustomRow(
    event: Extract<PublicAnalyticsEventBody, { kind: 'custom' }>,
    receivedAt: Date,
  ): AnalyticsEventInsertRow {
    const isShareEvent = SHARE_EVENT_CODE_SET.has(event.eventCode);
    const isRecommendationEvent = RECOMMENDATION_EVENT_CODE_SET.has(event.eventCode);
    const workId =
      (isShareEvent || isRecommendationEvent) && 'workId' in event ? (event.workId ?? null) : null;
    const chapterId = isShareEvent && 'chapterId' in event ? (event.chapterId ?? null) : null;
    return {
      event_id: event.eventId,
      event_type: event.eventCode,
      work_id: workId,
      chapter_id: chapterId,
      reading_attempt_id: null,
      reading_session_id: null,
      properties: event.properties ?? {},
      received_at: receivedAt,
    };
  }

  private buildWorkRow(
    event: PublicWorkAnalyticsEventBody,
    target: { workId: number; chapterId: number | null },
    receivedAt: Date,
  ): AnalyticsEventInsertRow {
    const properties = (
      event.attribution
        ? { ...event.properties, attribution: event.attribution }
        : (event.properties ?? {})
    ) as JsonValue;
    return {
      event_id: event.eventId,
      event_type: WORK_ANALYTICS_EVENT_TYPES[event.kind],
      work_id: target.workId,
      chapter_id: target.chapterId,
      reading_attempt_id: event.readingAttemptId ?? null,
      reading_session_id: event.readingSessionId ?? null,
      properties,
      received_at: receivedAt,
    };
  }

  private async resolveBatchWorkTargets(events: ReadonlyArray<PublicAnalyticsEventBody>): Promise<{
    publishedWorkIds: ReadonlySet<number>;
    publishedChapterWorkMap: ReadonlyMap<number, number>;
  }> {
    const detailWorkIdSet = new Set<number>();
    const chapterIdSet = new Set<number>();
    for (const event of events) {
      if (event.kind === 'detail') {
        detailWorkIdSet.add(event.id);
      } else if (event.kind === 'chapter' || event.kind === 'chapter_complete') {
        chapterIdSet.add(event.id);
      }
    }

    const detailWorkIds = [...detailWorkIdSet];
    const chapterIds = [...chapterIdSet];
    const [works, chapters] = await Promise.all([
      detailWorkIds.length > 0
        ? this.db.orm.public.Work.where({ status: PublishStatus.Published })
            .with(notDeleted)
            .where((w) => w.id.in(detailWorkIds))
            .select('id')
            .all()
        : Promise.resolve([]),
      chapterIds.length > 0
        ? this.db.orm.public.Chapter.with(notDeleted)
            .where((c) =>
              and(
                c.id.in(chapterIds),
                c.status.eq(PublishStatus.Published),
                c.work.some({ status: PublishStatus.Published, deleted_at: null }),
              ),
            )
            .select('id', 'work_id')
            .all()
        : Promise.resolve([]),
    ]);

    return {
      publishedWorkIds: new Set(works.map((work) => work.id)),
      publishedChapterWorkMap: new Map(chapters.map((chapter) => [chapter.id, chapter.work_id])),
    };
  }

  private matchBatchWorkTarget(
    event: PublicWorkAnalyticsEventBody,
    publishedWorkIds: ReadonlySet<number>,
    publishedChapterWorkMap: ReadonlyMap<number, number>,
  ): { workId: number; chapterId: number | null } | null {
    if (event.kind === 'detail') {
      return publishedWorkIds.has(event.id) ? { workId: event.id, chapterId: null } : null;
    }
    const workId = publishedChapterWorkMap.get(event.id);
    return workId !== undefined ? { workId, chapterId: event.id } : null;
  }

  private async resolveWorkTarget(
    event: PublicWorkAnalyticsEventBody,
  ): Promise<{ workId: number; chapterId: number | null }> {
    if (event.kind === 'detail') {
      const work = await this.db.orm.public.Work.where({
        id: event.id,
        status: PublishStatus.Published,
      })
        .with(notDeleted)
        .select('id')
        .first();
      if (!work) {
        throw new AppError('NOT_FOUND');
      }
      return { workId: work.id, chapterId: null };
    }

    const chapter = await this.db.orm.public.Chapter.with(notDeleted)
      .where((c) =>
        and(
          c.id.eq(event.id),
          c.status.eq(PublishStatus.Published),
          c.work.some({ status: PublishStatus.Published, deleted_at: null }),
        ),
      )
      .select('id', 'work_id')
      .first();
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    return { workId: chapter.work_id, chapterId: chapter.id };
  }
}
