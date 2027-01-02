import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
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
  ContentType,
  DAY_MS,
  formatSiteDate,
  PublishStatus,
  ResourceType,
  siteDayRange,
  siteDayStart,
  TagKind,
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
import { and, isUniqueConstraintError, notDeleted } from '@moelian/db';

import { resolveWorkLengthType } from './work-length.helper.ts';
import { WorksMapper } from './works.mapper.ts';
import type { WorkWithCoverAndTags } from './works.repository.ts';
import { WorksRepository } from './works.repository.ts';

export interface WorkChapterSyncOptions {
  publishWork?: boolean;
  now?: Date;
}

@Injectable()
export class WorksService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: WorksRepository,
    private readonly mapper: WorksMapper,
    private readonly resourcesService: ResourcesService,
    private readonly analyticsQueryService: AnalyticsQueryService,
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
    const works = await this.db.orm.public.Work.where({ status: PublishStatus.Published })
      .with(notDeleted)
      .where((w) => w.id.in(uniqueIds))
      .with(this.repository.withCoverAndTags)
      .all();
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
      this.db.orm.public.Work.with(notDeleted)
        .where((w) => w.id.in(uniqueIds))
        .include('cover')
        .all(),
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
    const work = await this.db.orm.public.Work.where({
      id,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .with(this.repository.withCoverAndTags)
      .first();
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

    const [latestMap, firstChapterMap] = await Promise.all([
      this.repository.listLatestPublishedChaptersByWorkIds([work.id]),
      this.repository.findFirstPublishedChapterIdsByWorkIds([work.id]),
    ]);
    return {
      work: this.mapper.toPublicSummary(work, latestMap.get(work.id)),
      firstChapterId: firstChapterMap.get(work.id) ?? null,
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
    const fresh = await this.analyticsQueryService.getPublicHotRankings({
      period: query.period,
      contentType: query.contentType,
      limit: query.limit,
      now,
    });
    const workMap = await this.listPublicSummariesByIds(fresh.entries.map((entry) => entry.workId));
    const items: Array<PublicWorkRankingItem> = [];
    for (const entry of fresh.entries) {
      const work = workMap.get(entry.workId);
      if (!work) continue;
      items.push({
        rank: items.length + 1,
        heatScore: entry.heatScore,
        work,
      });
    }

    return {
      period: query.period,
      updatedAt: fresh.updatedAt.toISOString(),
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
    const work = await this.db.orm.public.Work.where({ id })
      .with(notDeleted)
      .with(this.repository.withCoverAndTags)
      .first();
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
      const created = await this.db.transaction(async (tx) => {
        if ((await this.countByTitleInTx(tx, input.title)) > 0) {
          throw new AppError('WORK_TITLE_CONFLICT');
        }
        await this.assertValidWorkTagsInTx(tx, uniqueTagIds);

        const coverId = input.coverId ?? null;
        if (coverId !== null) {
          await this.resourcesService.activateInTx(coverId, ResourceType.Cover, tx);
        }

        const work = await tx.orm.public.Work.select('id').create({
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
          serial_status: input.serialStatus,
          cover_id: coverId,
          creator_id: creatorId,
          status: PublishStatus.Draft,
        });

        if (uniqueTagIds.length > 0) {
          await tx.orm.public.WorkTag.createAndCount(
            uniqueTagIds.map((tagId) => ({ work_id: work.id, tag_id: tagId })),
            { onConflict: 'skip' },
          );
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
      await this.db.transaction(async (tx) => {
        if (!(await this.lockWorkInTx(id, tx))) {
          throw new AppError('NOT_FOUND');
        }
        const work = await tx.orm.public.Work.where({ id })
          .with(notDeleted)
          .select('id', 'title', 'content_type', 'cover_id')
          .first();
        if (!work) {
          throw new AppError('NOT_FOUND');
        }

        if (input.contentType !== work.content_type) {
          const { count: chapterCount } = await tx.orm.public.Chapter.where({ work_id: id })
            .with(notDeleted)
            .aggregate((a) => ({ count: a.count() }));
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

        await tx.orm.public.Work.where({ id }).updateFirst({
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
          serial_status: input.serialStatus,
          cover_id: input.coverId,
        });

        await tx.orm.public.WorkTag.where({ work_id: id }).deleteAndCount();
        if (uniqueTagIds.length > 0) {
          await tx.orm.public.WorkTag.createAndCount(
            uniqueTagIds.map((tagId) => ({ work_id: id, tag_id: tagId })),
            { onConflict: 'skip' },
          );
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
    await this.db.transaction(async (tx) => {
      if (!(await this.lockWorkInTx(id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      const work = await tx.orm.public.Work.where({ id })
        .with(notDeleted)
        .select('id', 'published_at')
        .first();
      if (!work) {
        throw new AppError('NOT_FOUND');
      }

      if (status === PublishStatus.Published) {
        const { count: publishedChapterCount } = await tx.orm.public.Chapter.where({
          work_id: id,
          status: PublishStatus.Published,
        })
          .with(notDeleted)
          .aggregate((a) => ({ count: a.count() }));
        if (publishedChapterCount < 1) {
          throw new AppError('WORK_NO_PUBLISHED_CHAPTERS');
        }
      }

      await tx.orm.public.Work.where({ id }).updateFirst({
        status,
        published_at:
          status === PublishStatus.Published && work.published_at === null ? now : undefined,
      });
    });
  }

  async applyTag(workId: number, input: AdminWorkApplyTagBody): Promise<AdminWorkApplyTagOutput> {
    return this.db.transaction(async (tx) => {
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
        const added = await tx.orm.public.WorkTag.createAndCount(
          [{ work_id: workId, tag_id: tag.id }],
          { onConflict: 'skip' },
        );
        changed = added > 0;
      } else if (input.action === 'removeGenre') {
        const removed = await tx.orm.public.WorkTag.where((wt) =>
          and(
            wt.work_id.eq(workId),
            wt.tag_id.eq(input.tagId),
            wt.tag.some({ kind: TagKind.Genre }),
          ),
        ).deleteAndCount();
        changed = removed > 0;
      } else {
        const targetTagId = input.tagId;
        if (targetTagId !== null) {
          const tag = await this.findActiveTagInTx(targetTagId, tx);
          if (!tag) {
            throw new AppError('TAG_NOT_FOUND');
          }
          if (tag.kind !== TagKind.Ending) {
            throw new AppError('BAD_REQUEST', '目标标签不是结局标签');
          }
        }
        const deleted = await tx.orm.public.WorkTag.where((wt) =>
          and(wt.work_id.eq(workId), wt.tag.some({ kind: TagKind.Ending })),
        )
          .with((q) =>
            targetTagId !== null ? q.where((wt) => wt.tag_id.neq(targetTagId)) : undefined,
          )
          .deleteAndCount();
        const added =
          targetTagId !== null
            ? await tx.orm.public.WorkTag.createAndCount(
                [{ work_id: workId, tag_id: targetTagId }],
                { onConflict: 'skip' },
              )
            : 0;
        changed = deleted + added > 0;
      }

      if (changed) {
        await this.touchPublishedWorksUpdatedAtInTx([workId], tx);
      }

      const workTags = await tx.orm.public.WorkTag.where((wt) =>
        and(wt.work_id.eq(workId), wt.tag.some({ deleted_at: null })),
      )
        .select('tag_id')
        .include('tag', (tag) => tag.select('id', 'name', 'kind'))
        .orderBy((wt) => wt.tag_id.asc())
        .all();
      return { tags: workTags.flatMap((row) => (row.tag ? [row.tag] : [])) };
    });
  }

  async delete(id: number): Promise<void> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      if (!(await this.lockWorkInTx(id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      const work = await tx.orm.public.Work.where({ id })
        .with(notDeleted)
        .select('id', 'cover_id')
        .first();
      if (!work) {
        throw new AppError('NOT_FOUND');
      }
      const { count: chapterCount } = await tx.orm.public.Chapter.where({ work_id: id })
        .with(notDeleted)
        .aggregate((a) => ({ count: a.count() }));
      if (chapterCount > 0) {
        throw new AppError('WORK_HAS_CHAPTERS');
      }

      await tx.orm.public.Work.where({ id }).updateFirst({
        deleted_at: now,
        status: PublishStatus.Draft,
        cover_id: null,
      });
      await tx.orm.public.WorkTag.where({ work_id: id }).deleteAndCount();
      await this.resourcesService.releaseInTx([work.cover_id], tx, now);
    });
  }

  /** 按全站统一锁序加锁活跃作品行（Work FOR NO KEY UPDATE -> Chapter）。 */
  async lockWorkInTx(workId: number, tx: DbTransactionClient): Promise<boolean> {
    const row = await tx.orm.public.Work.where({ id: workId })
      .with(notDeleted)
      .select('id')
      .forNoKeyUpdate()
      .first();
    return row !== null;
  }

  /** 关联公开目录或标签实质变化时推进已发布作品 updated_at（集中维护 Work 表写归属）。 */
  async touchPublishedWorksUpdatedAtInTx(
    workIds: ReadonlyArray<number>,
    tx: DbTransactionClient,
    now: Date = new Date(),
  ): Promise<void> {
    if (workIds.length === 0) return;
    const ids = [...workIds];
    await tx.orm.public.Work.where({ status: PublishStatus.Published })
      .with(notDeleted)
      .where((w) => w.id.in(ids))
      .updateAndCount({ updated_at: now });
  }

  /** 章节发布、下架、删除或内容体量变化后同步重算篇幅、最新更新时间、可选上架及末章归零自动降级。 */
  async syncAfterChapterMutationInTx(
    workId: number,
    tx: DbTransactionClient,
    options?: WorkChapterSyncOptions,
  ): Promise<AdminWorkChapterSync> {
    const now = options?.now ?? new Date();
    const work = await tx.orm.public.Work.where({ id: workId })
      .with(notDeleted)
      .select('id', 'content_type', 'status', 'published_at')
      .first();
    if (!work) {
      throw new AppError('NOT_FOUND');
    }

    const stats = await tx.orm.public.Chapter.where({
      work_id: workId,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .aggregate((agg) => ({
        publishedCount: agg.count(),
        lastChapterPublishedAt: agg.max('published_at'),
        totalPageCount: agg.sum('page_count'),
        totalWordCount: agg.sum('word_count'),
      }));
    const publishedCount = stats.publishedCount;
    const lastChapterPublishedAt = stats.lastChapterPublishedAt;
    const publishedTotalVolume =
      work.content_type === ContentType.Manga
        ? (stats.totalPageCount ?? 0)
        : (stats.totalWordCount ?? 0);
    const nextLengthType = resolveWorkLengthType(work.content_type, publishedTotalVolume);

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

    await tx.orm.public.Work.where({ id: workId }).updateFirst({
      status: nextStatus,
      published_at: nextPublishedAt,
      last_chapter_published_at: lastChapterPublishedAt,
      length_type: nextLengthType,
    });

    return {
      workAutoUnpublished,
      workStatus: nextStatus,
      lastChapterPublishedAt: lastChapterPublishedAt ? lastChapterPublishedAt.toISOString() : null,
      lengthType: nextLengthType,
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
    const { count } = await tx.orm.public.Work.where({ title })
      .with(notDeleted)
      .with((q) => (excludeId !== undefined ? q.where((w) => w.id.neq(excludeId)) : undefined))
      .aggregate((a) => ({ count: a.count() }));
    return count;
  }

  private async findActiveTagInTx(
    tagId: number,
    tx: DbTransactionClient,
  ): Promise<{ id: number; kind: TagKind } | null> {
    return tx.orm.public.Tag.where({ id: tagId }).with(notDeleted).select('id', 'kind').first();
  }

  private async assertValidWorkTagsInTx(
    tx: DbTransactionClient,
    uniqueTagIds: Array<number>,
  ): Promise<void> {
    if (uniqueTagIds.length === 0) return;
    const activeTags = await tx.orm.public.Tag.with(notDeleted)
      .where((t) => t.id.in(uniqueTagIds))
      .select('id', 'kind')
      .all();
    if (activeTags.length !== uniqueTagIds.length) {
      throw new AppError('TAG_NOT_FOUND');
    }
    const endingCount = activeTags.filter((tag) => tag.kind === TagKind.Ending).length;
    if (endingCount > 1) {
      throw new AppError('MULTIPLE_ENDING_TAGS');
    }
  }
}
