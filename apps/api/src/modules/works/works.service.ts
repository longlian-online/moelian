import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import type {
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
import { WorkEntrySchema } from '@moelian/contracts/common';
import type { WorkMetadata } from '@moelian/contracts/common';
import type {
  PublicWorkDetail,
  PublicWorkListOutput,
  PublicWorkListQuery,
  PublicWorkPopularQuery,
  PublicWorkSuggestion,
  PublicWorkSummary,
} from '@moelian/contracts/public';
import type { DbClient, DbTransactionClient, Work } from '@moelian/db';
import {
  isUniqueConstraintError,
  notFilter,
  Prisma,
  PublishStatus,
  ResourceType,
  TagKind,
} from '@moelian/db';

import { WorksMapper } from './works.mapper.ts';
import { WORK_INCLUDE, WorksRepository } from './works.repository.ts';
import type { WorkWithCoverAndTags } from './works.repository.ts';

export interface WorkChapterSyncOptions {
  publishWork?: boolean;
  now?: Date;
}

@Injectable()
export class WorksService {
  private async createInTx(
    tx: DbTransactionClient,
    input: AdminWorkCreateBody,
    source: Pick<
      Prisma.WorkUncheckedCreateInput,
      'creator_id' | 'submitter_id' | 'status' | 'published_at' | 'last_chapter_published_at'
    >,
  ) {
    const uniqueTagIds = [...new Set(input.tagIds)];
    await this.assertWorkTitleAvailableInTx(tx, input.title);
    await this.assertValidWorkTagsInTx(tx, uniqueTagIds);

    const coverId = input.coverId ?? null;
    if (coverId !== null) {
      await this.resourcesService.activateInTx(coverId, ResourceType.Cover, tx);
    }

    const work = await tx.work.create({
      data: {
        ...this.metadataFields(input),
        content_type: input.contentType,
        group: input.group ?? null,
        serial_status: input.serialStatus,
        cover_id: coverId,
        ...source,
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
  }

  async createSubmittedWork(
    tx: DbTransactionClient,
    input: AdminWorkCreateBody,
    submitterId: number,
  ) {
    try {
      return await this.createInTx(tx, input, {
        submitter_id: submitterId,
        status: PublishStatus.Draft,
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('WORK_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async applyPendingEntryInTx(
    tx: DbTransactionClient,
    work: Pick<
      Work,
      | 'id'
      | 'title'
      | 'author'
      | 'description'
      | 'length_type'
      | 'content_type'
      | 'serial_status'
      | 'group'
      | 'cover_id'
      | 'pending_cover_id'
      | 'pending_entry'
    > & { tagIds: Array<number> },
  ) {
    if (work.pending_entry === null && work.pending_cover_id === null) return;
    const pending = WorkEntrySchema.parse(
      work.pending_entry ?? {
        title: work.title,
        author: work.author,
        description: work.description,
        lengthType: work.length_type,
        contentType: work.content_type,
        serialStatus: work.serial_status,
        group: work.group,
        tagIds: work.tagIds,
      },
    );
    await this.updateDetailsInTx(tx, work, {
      ...pending,
      coverId: work.pending_cover_id ?? work.cover_id,
    });
    await tx.work.update({
      where: { id: work.id },
      data: { pending_entry: Prisma.DbNull, pending_cover_id: null },
    });
  }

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
    const works = await this.db.work.findMany({
      where: {
        id: { in: uniqueIds },
        status: PublishStatus.Published,
        deleted_at: null,
        submitter_id: null,
      },
      include: WORK_INCLUDE,
    });
    const summaries = await this.toPublicSummaries(works);
    return new Map(summaries.map((item) => [item.id, item]));
  }

  async getPublicDetail(id: number): Promise<PublicWorkDetail> {
    const work = await this.db.work.findFirst({
      where: { id, status: PublishStatus.Published, deleted_at: null },
      include: WORK_INCLUDE,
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
    try {
      return await this.db.$transaction((tx) =>
        this.createInTx(tx, input, { creator_id: creatorId, status: PublishStatus.Draft }),
      );
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('WORK_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async updateDetailsInTx(
    tx: DbTransactionClient,
    work: Pick<Work, 'id' | 'title' | 'cover_id'>,
    input: AdminWorkUpdateBody,
  ) {
    const id = work.id;
    const uniqueTagIds = [...new Set(input.tagIds)];
    await this.assertValidWorkTagsInTx(tx, uniqueTagIds);

    const updated = await this.updateMetadataInTx(tx, work, input, {
      content_type: input.contentType,
      group: input.group ?? null,
      serial_status: input.serialStatus,
      cover_id: input.coverId,
    });

    await tx.workTag.deleteMany({ where: { work_id: id } });
    if (uniqueTagIds.length > 0) {
      await tx.workTag.createMany({
        data: uniqueTagIds.map((tagId) => ({ work_id: id, tag_id: tagId })),
        skipDuplicates: true,
      });
    }
    return updated;
  }

  async update(id: number, input: AdminWorkUpdateBody): Promise<void> {
    const now = new Date();
    try {
      await this.db.$transaction(async (tx) => {
        if (!(await this.lockWorkInTx(id, tx))) {
          throw new AppError('NOT_FOUND');
        }
        const work = await tx.work.findFirst({
          where: { id, deleted_at: null },
          select: { id: true, title: true, content_type: true, cover_id: true, submitter_id: true },
        });
        if (!work) {
          throw new AppError('NOT_FOUND');
        }
        this.assertOfficialWorkMutation(work.submitter_id);

        if (input.contentType !== work.content_type) {
          const chapterCount = await tx.chapter.count({
            where: { work_id: id, deleted_at: null },
          });
          if (chapterCount > 0) {
            throw new AppError('WORK_CONTENT_TYPE_LOCKED');
          }
        }

        await this.resourcesService.swapResourceInTx(
          input.coverId,
          work.cover_id,
          ResourceType.Cover,
          tx,
          now,
        );
        await this.updateDetailsInTx(tx, work, input);
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('WORK_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async assertHasPublishedChapter(tx: DbTransactionClient, workId: number) {
    const chapter = await tx.chapter.findFirst({
      where: {
        work_id: workId,
        deleted_at: null,
        status: PublishStatus.Published,
        product_id: { not: null },
      },
      select: { id: true },
    });
    if (!chapter) throw new AppError('WORK_NO_PUBLISHED_CHAPTERS');
  }

  async updateStatus(id: number, status: PublishStatus): Promise<void> {
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      if (!(await this.lockWorkInTx(id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      const work = await tx.work.findFirst({
        where: { id, deleted_at: null },
        select: { id: true, published_at: true, submitter_id: true },
      });
      if (!work) {
        throw new AppError('NOT_FOUND');
      }

      this.assertOfficialWorkMutation(work.submitter_id);
      if (status === PublishStatus.Published) {
        await this.assertHasPublishedChapter(tx, id);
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
      await this.assertOfficialWorkMutationInTx(tx, workId);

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
        select: { id: true, cover_id: true, submitter_id: true },
      });
      if (!work) {
        throw new AppError('NOT_FOUND');
      }
      this.assertOfficialWorkMutation(work.submitter_id);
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

  assertOfficialWorkMutation(submitterId: number | null) {
    if (submitterId !== null) throw new AppError('BAD_REQUEST', '请通过投稿管理调整作品');
  }

  async assertOfficialWorkMutationInTx(tx: DbTransactionClient, workId: number) {
    const work = await tx.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: { submitter_id: true },
    });
    if (!work) throw new AppError('NOT_FOUND');
    this.assertOfficialWorkMutation(work.submitter_id);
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
      select: { id: true, status: true, published_at: true, submitter_id: true },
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
      work.submitter_id === null &&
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

  workMetadata({
    title,
    author,
    description,
    length_type,
  }: Pick<Work, 'title' | 'author' | 'description' | 'length_type'>): WorkMetadata {
    return { title, author, description, lengthType: length_type };
  }
  metadataFields({ title, author, description, lengthType }: WorkMetadata) {
    return { title, author, description, length_type: lengthType };
  }
  async assertWorkTitleAvailableInTx(tx: DbTransactionClient, title: string, excludeId?: number) {
    if (await tx.work.count({ where: { title, deleted_at: null, id: notFilter(excludeId) } }))
      throw new AppError('WORK_TITLE_CONFLICT');
  }
  private async updateMetadataInTx(
    tx: DbTransactionClient,
    work: Pick<Work, 'id' | 'title'>,
    input: WorkMetadata,
    extra: Prisma.WorkUncheckedUpdateInput,
  ) {
    if (input.title !== work.title)
      await this.assertWorkTitleAvailableInTx(tx, input.title, work.id);
    return tx.work.update({
      where: { id: work.id },
      data: { ...extra, ...this.metadataFields(input) },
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

  async assertValidWorkTagsInTx(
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
