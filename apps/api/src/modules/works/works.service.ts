import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { z } from 'zod';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import type { PublicHotRankingRow } from '#modules/analytics/analytics-query.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import type {
  AdminFeaturedWorkSnapshot,
  AdminWorkApplyTagBody,
  AdminWorkApplyTagOutput,
  AdminWorkChapterSync,
  AdminWorkCreateBody,
  AdminWorkCreateOutput,
  AdminWorkDetail,
  AdminWorkListOutput,
  AdminWorkListQuery,
  AdminWorkUpdateBody,
} from '@moelian/contracts/admin';
import {
  buildWorkSearchCompactFields,
  DAY_MS,
  formatSiteDate,
  siteDayRange,
  siteDayStart,
} from '@moelian/contracts/common';
import type {
  PublicWorkDetail,
  PublicWorkListOutput,
  PublicWorkListQuery,
  PublicWorkPopularQuery,
  PublicWorkRandomOutput,
  PublicWorkRandomQuery,
  PublicWorkRankingItem,
  PublicWorkRankingOutput,
  PublicWorkRankingQuery,
  PublicWorkSuggestion,
  PublicWorkSummary,
  PublicWorkTimelineDay,
  PublicWorkTimelineItem,
  PublicWorkTimelineOutput,
  PublicWorkTimelineQuery,
} from '@moelian/contracts/public';
import type { DbClient, DbTransactionClient } from '@moelian/db';
import {
  isUniqueConstraintError,
  notFilter,
  PublishStatus,
  ResourceType,
  TagKind,
  WORK_SEARCH_OMIT,
} from '@moelian/db';

import { WorksMapper } from './works.mapper.ts';
import { WORK_COVER_ONLY_INCLUDE, WORK_INCLUDE, WorksRepository } from './works.repository.ts';
import type { WorkWithCoverAndTags } from './works.repository.ts';

export interface WorkChapterSyncOptions {
  publishWork?: boolean;
  now?: Date;
}

const HOUR_MS = 60 * 60 * 1000;
const RANKING_REFRESH_MINUTE_MS = 8 * 60 * 1000;
const PUBLIC_RANKING_CACHE_LIMIT = 50;
const PUBLIC_RANKING_SUMMARY_BUFFER = 6;

const CachedHotRankingPayloadSchema = z.object({
  updatedAt: z.string(),
  entries: z.array(
    z.object({
      workId: z.number().int().positive(),
      heatScore: z.number().int().nonnegative(),
    }),
  ),
});

type CachedHotRankingPayload = z.infer<typeof CachedHotRankingPayloadSchema>;

const computeNextHourlyRankingTtlSec = (now: Date): number => {
  const hourStartMs = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const currentHourRefreshMs = hourStartMs + RANKING_REFRESH_MINUTE_MS;
  const targetMs =
    now.getTime() < currentHourRefreshMs
      ? currentHourRefreshMs
      : hourStartMs + HOUR_MS + RANKING_REFRESH_MINUTE_MS;
  return Math.max(60, Math.ceil((targetMs - now.getTime()) / 1000));
};

const parseCachedHotRanking = (raw: string): CachedHotRankingPayload | null => {
  try {
    const parsed = CachedHotRankingPayloadSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

@Injectable()
export class WorksService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: WorksRepository,
    private readonly mapper: WorksMapper,
    private readonly resourcesService: ResourcesService,
    private readonly analyticsQueryService: AnalyticsQueryService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
    @Optional() private readonly appConfig?: AppConfigService,
    @Optional() private readonly logger?: AppLoggerService,
  ) {}

  async listPublic(query: PublicWorkListQuery): Promise<PublicWorkListOutput> {
    const { items, total } = await this.repository.listForPublic(query);
    return {
      items: await this.toPublicSummaries(items),
      total,
    };
  }

  async listPublicSummariesByIds(ids: Array<number>): Promise<Map<number, PublicWorkSummary>> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return new Map();
    }
    const works = await this.db.work.findMany({
      where: {
        id: { in: uniqueIds },
        status: PublishStatus.Published,
        deleted_at: null,
      },
      include: WORK_INCLUDE,
      omit: WORK_SEARCH_OMIT,
    });
    const summaries = await this.toPublicSummaries(works);
    return new Map(summaries.map((item) => [item.id, item]));
  }

  async listFirstPublishedChapterIds(workIds: ReadonlyArray<number>): Promise<Map<number, number>> {
    return this.repository.findFirstPublishedChapterIdsByWorkIds(workIds);
  }

  async listAdminFeaturedSnapshotsByIds(
    ids: ReadonlyArray<number>,
  ): Promise<Map<number, AdminFeaturedWorkSnapshot>> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) return new Map();

    const [works, latestMap] = await Promise.all([
      this.db.work.findMany({
        where: { id: { in: uniqueIds }, deleted_at: null },
        include: WORK_COVER_ONLY_INCLUDE,
      }),
      this.repository.listLatestPublishedChaptersByWorkIds(uniqueIds),
    ]);
    const result = new Map<number, AdminFeaturedWorkSnapshot>();
    for (const work of works) {
      result.set(
        work.id,
        this.mapper.toAdminFeaturedSnapshot(work, latestMap.get(work.id)?.published_count ?? 0),
      );
    }
    return result;
  }

  async getPublicDetail(id: number): Promise<PublicWorkDetail> {
    const work = await this.db.work.findFirst({
      where: { id, status: PublishStatus.Published, deleted_at: null },
      include: WORK_INCLUDE,
      omit: WORK_SEARCH_OMIT,
    });
    if (!work) {
      throw new AppError('NOT_FOUND');
    }

    const chapters = await this.repository.listPublishedChaptersForWork(work.id);
    return this.mapper.toPublicDetail(work, chapters);
  }

  async listPopularPublic(
    query: PublicWorkPopularQuery,
    now?: Date,
  ): Promise<Array<PublicWorkSummary>> {
    const works = await this.repository.listPopularForPublic(query, now);
    return this.toPublicSummaries(works);
  }

  async suggestPublic(key: string): Promise<Array<PublicWorkSuggestion>> {
    const works = await this.repository.suggestForPublic(key);
    return works.map((item) => this.mapper.toPublicSuggestion(item));
  }

  async getRandomPublic(query: PublicWorkRandomQuery): Promise<PublicWorkRandomOutput> {
    const work = await this.repository.pickRandomPublishedWork(
      query.excludeWorkIds,
      query.contentType,
    );
    if (!work) {
      throw new AppError('NOT_FOUND', '暂无可抽取的作品');
    }

    const [latestMap, firstChapterId] = await Promise.all([
      this.repository.listLatestPublishedChaptersByWorkIds([work.id]),
      this.repository.findFirstPublishedChapterId(work.id),
    ]);
    return {
      work: this.mapper.toPublicSummary(work, latestMap.get(work.id)),
      firstChapterId,
    };
  }

  async getTimelinePublic(
    query: PublicWorkTimelineQuery,
    now = new Date(),
  ): Promise<PublicWorkTimelineOutput> {
    const today = formatSiteDate(now);
    const todayStartMs = siteDayStart(today).getTime();
    const dateList = Array.from({ length: query.days }, (_, offset) =>
      formatSiteDate(todayStartMs - offset * DAY_MS),
    );
    const oldestDate = dateList.at(-1) ?? today;
    const { start, end } = siteDayRange(oldestDate, today);

    const rows = await this.repository.listTimelineChapterUpdates(start, end, query.contentType);
    const workMap = await this.listPublicSummariesByIds(rows.map((row) => row.work_id));

    const rowsByDate = new Map<string, Array<(typeof rows)[number]>>();
    for (const row of rows) {
      const bucket = rowsByDate.get(row.site_date);
      if (bucket) {
        bucket.push(row);
      } else {
        rowsByDate.set(row.site_date, [row]);
      }
    }

    const days: Array<PublicWorkTimelineDay> = dateList.map((date) => {
      const dayRows = (rowsByDate.get(date) ?? []).toSorted((a, b) => {
        const timeDiff = b.published_at.getTime() - a.published_at.getTime();
        if (timeDiff !== 0) return timeDiff;
        const orderDiff = b.chapter_sort_order - a.chapter_sort_order;
        return orderDiff !== 0 ? orderDiff : b.chapter_id - a.chapter_id;
      });
      const items: Array<PublicWorkTimelineItem> = [];
      for (const row of dayRows) {
        const work = workMap.get(row.work_id);
        if (!work) continue;
        items.push({
          work,
          latestChapterId: row.chapter_id,
          latestChapterTitle: row.chapter_title,
          latestChapterSortOrder: row.chapter_sort_order,
          updatedAt: row.published_at.toISOString(),
        });
      }
      return {
        date,
        count: items.length,
        items,
      };
    });

    return { days };
  }

  async getRankingsPublic(
    query: PublicWorkRankingQuery,
    now = new Date(),
  ): Promise<PublicWorkRankingOutput> {
    const scope =
      query.contentType === 'Manga' ? 'manga' : query.contentType === 'Novel' ? 'novel' : 'all';
    const prefix = this.appConfig?.redis.keyPrefix ?? 'moelian';
    const cacheKey = `${prefix}:rank:hot:${query.period}:${scope}`;

    let cached: CachedHotRankingPayload | null = null;
    if (this.redis) {
      try {
        const raw = await this.redis.get(cacheKey);
        if (raw) {
          cached = parseCachedHotRanking(raw);
        }
      } catch (error: unknown) {
        this.logger?.warn('热度排行榜 Redis 读取降级', {
          event: 'works.rankings.redis_read_degraded',
          cacheKey,
          error,
        });
      }
    }

    if (!cached) {
      const fresh = await this.analyticsQueryService.getPublicHotRankings({
        period: query.period,
        contentType: query.contentType,
        limit: PUBLIC_RANKING_CACHE_LIMIT,
        now,
      });
      cached = {
        updatedAt: fresh.updatedAt.toISOString(),
        entries: fresh.entries,
      };
      if (this.redis) {
        const ttlSec = computeNextHourlyRankingTtlSec(now);
        try {
          await this.redis.set(cacheKey, JSON.stringify(cached), 'EX', ttlSec);
        } catch (error: unknown) {
          this.logger?.warn('热度排行榜 Redis 写入降级', {
            event: 'works.rankings.redis_write_degraded',
            cacheKey,
            error,
          });
        }
      }
    }

    const initialSliceEnd = Math.min(
      cached.entries.length,
      query.limit + PUBLIC_RANKING_SUMMARY_BUFFER,
    );
    const workMap = await this.listPublicSummariesByIds(
      cached.entries.slice(0, initialSliceEnd).map((entry) => entry.workId),
    );
    const items: Array<PublicWorkRankingItem> = [];
    const appendResolved = (entries: ReadonlyArray<PublicHotRankingRow>) => {
      for (const entry of entries) {
        const work = workMap.get(entry.workId);
        if (!work) continue;
        items.push({
          rank: items.length + 1,
          heatScore: entry.heatScore,
          work,
        });
        if (items.length >= query.limit) break;
      }
    };

    appendResolved(cached.entries.slice(0, initialSliceEnd));
    if (items.length < query.limit && initialSliceEnd < cached.entries.length) {
      const remainingEntries = cached.entries.slice(initialSliceEnd);
      const extraMap = await this.listPublicSummariesByIds(
        remainingEntries.map((entry) => entry.workId),
      );
      for (const [id, summary] of extraMap) {
        workMap.set(id, summary);
      }
      appendResolved(remainingEntries);
    }

    return {
      period: query.period,
      updatedAt: cached.updatedAt,
      items,
    };
  }

  async listAdmin(query: AdminWorkListQuery): Promise<AdminWorkListOutput> {
    if (query.sort === 'viewCount' || query.sort === 'chapterViewCount') {
      const candidateIds = await this.repository.listAdminCandidateIds(query);
      if (candidateIds.length === 0) {
        return { items: [], total: 0 };
      }

      const skip = (query.page - 1) * query.limit;
      const { ids, visits } = await this.analyticsQueryService.rankWorkIdsByMetrics({
        candidateIds,
        metric: query.sort,
        order: query.order ?? 'desc',
        skip,
        take: query.limit,
      });
      if (ids.length === 0) {
        return { items: [], total: candidateIds.length };
      }

      const [items, healthMap] = await Promise.all([
        this.repository.findByOrderedIds(ids),
        this.repository.summarizeWorkHealth(ids),
      ]);
      return {
        items: items.map((item) =>
          this.mapper.toAdminListItem(item, healthMap.get(item.id), visits.get(item.id)),
        ),
        total: candidateIds.length,
      };
    }

    const { items, total } = await this.repository.listForAdmin(query);
    if (items.length === 0) {
      return { items: [], total };
    }

    const workIds = items.map((item) => item.id);
    const [healthMap, visits] = await Promise.all([
      this.repository.summarizeWorkHealth(workIds),
      this.analyticsQueryService.workVisitCounts(workIds),
    ]);
    return {
      items: items.map((item) =>
        this.mapper.toAdminListItem(item, healthMap.get(item.id), visits.get(item.id)),
      ),
      total,
    };
  }

  async getAdminDetail(id: number): Promise<AdminWorkDetail> {
    const work = await this.db.work.findFirst({
      where: { id, deleted_at: null },
      include: WORK_INCLUDE,
      omit: WORK_SEARCH_OMIT,
    });
    if (!work) {
      throw new AppError('NOT_FOUND');
    }

    const [healthMap, visits] = await Promise.all([
      this.repository.summarizeWorkHealth([id]),
      this.analyticsQueryService.workVisitCounts([id]),
    ]);
    return this.mapper.toAdminDetail(work, healthMap.get(id), visits.get(id));
  }

  async create(input: AdminWorkCreateBody, creatorId: number): Promise<AdminWorkCreateOutput> {
    const uniqueTagIds = [...new Set(input.tagIds)];
    try {
      const created = await this.db.$transaction(async (tx) => {
        if ((await this.countByTitleInTx(tx, input.title)) > 0) {
          throw new AppError('WORK_TITLE_CONFLICT');
        }
        await this.assertValidWorkTagsInTx(tx, uniqueTagIds);

        const coverId = input.coverId ?? null;
        if (coverId !== null) {
          await this.resourcesService.activateInTx(coverId, ResourceType.Cover, tx);
        }

        const work = await tx.work.create({
          data: {
            title: input.title,
            content_type: input.contentType,
            author: input.author,
            group: input.group ?? null,
            ...buildWorkSearchCompactFields({
              title: input.title,
              author: input.author,
              group: input.group ?? null,
            }),
            description: input.description,
            length_type: input.lengthType,
            serial_status: input.serialStatus,
            cover_id: coverId,
            creator_id: creatorId,
            status: PublishStatus.Draft,
          },
          select: { id: true },
        });

        if (uniqueTagIds.length > 0) {
          await tx.workTag.createMany({
            data: uniqueTagIds.map((tagId) => ({ work_id: work.id, tag_id: tagId })),
            skipDuplicates: true,
          });
        }
        return work;
      });
      return { id: created.id };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('WORK_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async update(id: number, input: AdminWorkUpdateBody): Promise<void> {
    const uniqueTagIds = [...new Set(input.tagIds)];
    const now = new Date();
    try {
      await this.db.$transaction(async (tx) => {
        if (!(await this.lockWorkInTx(id, tx))) {
          throw new AppError('NOT_FOUND');
        }
        const work = await tx.work.findFirst({
          where: { id, deleted_at: null },
          select: { id: true, title: true, content_type: true, cover_id: true },
        });
        if (!work) {
          throw new AppError('NOT_FOUND');
        }

        if (input.contentType !== work.content_type) {
          const chapterCount = await tx.chapter.count({
            where: { work_id: id, deleted_at: null },
          });
          if (chapterCount > 0) {
            throw new AppError('WORK_CONTENT_TYPE_LOCKED');
          }
        }

        if (input.title !== work.title && (await this.countByTitleInTx(tx, input.title, id)) > 0) {
          throw new AppError('WORK_TITLE_CONFLICT');
        }
        await this.assertValidWorkTagsInTx(tx, uniqueTagIds);

        await this.resourcesService.swapResourceInTx(
          input.coverId,
          work.cover_id,
          ResourceType.Cover,
          tx,
          now,
        );

        await tx.work.update({
          where: { id },
          data: {
            title: input.title,
            content_type: input.contentType,
            author: input.author,
            group: input.group ?? null,
            ...buildWorkSearchCompactFields({
              title: input.title,
              author: input.author,
              group: input.group ?? null,
            }),
            description: input.description,
            length_type: input.lengthType,
            serial_status: input.serialStatus,
            cover_id: input.coverId,
          },
        });

        await tx.workTag.deleteMany({ where: { work_id: id } });
        if (uniqueTagIds.length > 0) {
          await tx.workTag.createMany({
            data: uniqueTagIds.map((tagId) => ({ work_id: id, tag_id: tagId })),
            skipDuplicates: true,
          });
        }
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('WORK_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async updateStatus(id: number, status: PublishStatus): Promise<void> {
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      if (!(await this.lockWorkInTx(id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      const work = await tx.work.findFirst({
        where: { id, deleted_at: null },
        select: { id: true, published_at: true },
      });
      if (!work) {
        throw new AppError('NOT_FOUND');
      }

      if (status === PublishStatus.Published) {
        const publishedChapterCount = await tx.chapter.count({
          where: { work_id: id, deleted_at: null, status: PublishStatus.Published },
        });
        if (publishedChapterCount < 1) {
          throw new AppError('WORK_NO_PUBLISHED_CHAPTERS');
        }
      }

      await tx.work.update({
        where: { id },
        data: {
          status,
          published_at:
            status === PublishStatus.Published && work.published_at === null ? now : undefined,
        },
      });
    });
  }

  async applyTag(workId: number, input: AdminWorkApplyTagBody): Promise<AdminWorkApplyTagOutput> {
    return this.db.$transaction(async (tx) => {
      if (!(await this.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }

      let changed = false;

      if (input.action === 'addGenre') {
        const tag = await this.findActiveTagInTx(input.tagId, tx);
        if (!tag) {
          throw new AppError('TAG_NOT_FOUND');
        }
        if (tag.kind !== TagKind.Genre) {
          throw new AppError('BAD_REQUEST', '目标标签不是题材标签');
        }
        const { count } = await tx.workTag.createMany({
          data: [{ work_id: workId, tag_id: tag.id }],
          skipDuplicates: true,
        });
        changed = count > 0;
      } else if (input.action === 'removeGenre') {
        const { count } = await tx.workTag.deleteMany({
          where: { work_id: workId, tag_id: input.tagId, tag: { kind: TagKind.Genre } },
        });
        changed = count > 0;
      } else {
        if (input.tagId !== null) {
          const tag = await this.findActiveTagInTx(input.tagId, tx);
          if (!tag) {
            throw new AppError('TAG_NOT_FOUND');
          }
          if (tag.kind !== TagKind.Ending) {
            throw new AppError('BAD_REQUEST', '目标标签不是结局标签');
          }
        }
        const deleted = await tx.workTag.deleteMany({
          where: {
            work_id: workId,
            tag: { kind: TagKind.Ending },
            ...(input.tagId !== null ? { tag_id: { not: input.tagId } } : {}),
          },
        });
        const added =
          input.tagId !== null
            ? (
                await tx.workTag.createMany({
                  data: [{ work_id: workId, tag_id: input.tagId }],
                  skipDuplicates: true,
                })
              ).count
            : 0;
        changed = deleted.count + added > 0;
      }

      if (changed) {
        await this.touchPublishedWorksUpdatedAtInTx([workId], tx);
      }

      const workTags = await tx.workTag.findMany({
        where: { work_id: workId, tag: { deleted_at: null } },
        select: { tag: { select: { id: true, name: true, kind: true } } },
        orderBy: { tag_id: 'asc' },
      });
      return { tags: workTags.map((row) => row.tag) };
    });
  }

  async delete(id: number): Promise<void> {
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      if (!(await this.lockWorkInTx(id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      const work = await tx.work.findFirst({
        where: { id, deleted_at: null },
        select: { id: true, cover_id: true },
      });
      if (!work) {
        throw new AppError('NOT_FOUND');
      }
      const chapterCount = await tx.chapter.count({
        where: { work_id: id, deleted_at: null },
      });
      if (chapterCount > 0) {
        throw new AppError('WORK_HAS_CHAPTERS');
      }

      await tx.work.update({
        where: { id },
        data: {
          deleted_at: now,
          status: PublishStatus.Draft,
          cover_id: null,
        },
      });
      await tx.workTag.deleteMany({ where: { work_id: id } });
      await this.resourcesService.releaseInTx([work.cover_id], tx, now);
    });
  }

  /** 按全站统一锁序加锁活跃作品行（Work FOR UPDATE -> Chapter）。 */
  async lockWorkInTx(workId: number, tx: DbTransactionClient): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT "id" FROM "Work" WHERE "id" = ${workId} AND "deleted_at" IS NULL FOR UPDATE
    `;
    return rows.length > 0;
  }

  /** 关联公开目录或标签实质变化时推进已发布作品 updated_at（集中维护 Work 表写归属）。 */
  async touchPublishedWorksUpdatedAtInTx(
    workIds: ReadonlyArray<number>,
    tx: DbTransactionClient,
    now: Date = new Date(),
  ): Promise<void> {
    if (workIds.length === 0) return;
    await tx.work.updateMany({
      where: {
        id: { in: [...workIds] },
        status: PublishStatus.Published,
        deleted_at: null,
      },
      data: { updated_at: now },
    });
  }

  /** 章节发布、下架或删除后同步重算作品最新更新时间、可选上架及末章归零自动降级。 */
  async syncAfterChapterMutationInTx(
    workId: number,
    tx: DbTransactionClient,
    options?: WorkChapterSyncOptions,
  ): Promise<AdminWorkChapterSync> {
    const now = options?.now ?? new Date();
    const work = await tx.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: { id: true, status: true, published_at: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND');
    }

    const stats = await tx.chapter.aggregate({
      where: {
        work_id: workId,
        deleted_at: null,
        status: PublishStatus.Published,
      },
      _count: { _all: true },
      _max: { published_at: true },
    });
    const publishedCount = stats._count._all;
    const lastChapterPublishedAt = stats._max.published_at;

    let nextStatus = work.status;
    let nextPublishedAt = work.published_at;
    let workAutoUnpublished = false;

    if (work.status === PublishStatus.Published && publishedCount === 0) {
      nextStatus = PublishStatus.Draft;
      workAutoUnpublished = true;
    } else if (
      options?.publishWork === true &&
      work.status === PublishStatus.Draft &&
      publishedCount >= 1
    ) {
      nextStatus = PublishStatus.Published;
      nextPublishedAt ??= now;
    }

    await tx.work.update({
      where: { id: workId },
      data: {
        status: nextStatus,
        published_at: nextPublishedAt,
        last_chapter_published_at: lastChapterPublishedAt,
      },
    });

    return {
      workAutoUnpublished,
      workStatus: nextStatus,
      lastChapterPublishedAt: lastChapterPublishedAt ? lastChapterPublishedAt.toISOString() : null,
    };
  }

  private async toPublicSummaries(
    items: Array<WorkWithCoverAndTags>,
  ): Promise<Array<PublicWorkSummary>> {
    if (items.length === 0) {
      return [];
    }
    const latestByWorkId = await this.repository.listLatestPublishedChaptersByWorkIds(
      items.map((item) => item.id),
    );
    return items.map((item) => this.mapper.toPublicSummary(item, latestByWorkId.get(item.id)));
  }

  private async countByTitleInTx(
    tx: DbTransactionClient,
    title: string,
    excludeId?: number,
  ): Promise<number> {
    return tx.work.count({
      where: {
        title,
        deleted_at: null,
        id: notFilter(excludeId),
      },
    });
  }

  private async findActiveTagInTx(
    tagId: number,
    tx: DbTransactionClient,
  ): Promise<{ id: number; kind: TagKind } | null> {
    return tx.tag.findFirst({
      where: { id: tagId, deleted_at: null },
      select: { id: true, kind: true },
    });
  }

  private async assertValidWorkTagsInTx(
    tx: DbTransactionClient,
    uniqueTagIds: Array<number>,
  ): Promise<void> {
    if (uniqueTagIds.length === 0) return;
    const activeTags = await tx.tag.findMany({
      where: { id: { in: uniqueTagIds }, deleted_at: null },
      select: { id: true, kind: true },
    });
    if (activeTags.length !== uniqueTagIds.length) {
      throw new AppError('TAG_NOT_FOUND');
    }
    const endingCount = activeTags.filter((tag) => tag.kind === TagKind.Ending).length;
    if (endingCount > 1) {
      throw new AppError('MULTIPLE_ENDING_TAGS');
    }
  }
}
