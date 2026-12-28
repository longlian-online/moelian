import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminChapterBatchDeleteBody,
  AdminChapterBatchDeleteOutput,
  AdminChapterBatchStatusBody,
  AdminChapterListOutput,
  AdminChapterListQuery,
  AdminChapterPreviewMangaPage,
  AdminChapterPreviewNovelBlock,
  AdminChapterPreviewOutput,
  AdminChapterPublishAllBody,
  AdminChapterStatusMutationOutput,
  AdminChapterUpdateBody,
  AdminChapterUpdateNovelIndexBody,
  AdminChapterUpdateNovelIndexOutput,
} from '@moelian/contracts/admin';
import {
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NOVEL_LEGACY_IMAGE_URL_PATTERN,
  ReadableNovelIndexSchema,
} from '@moelian/contracts/common';
import type {
  ChapterUploadFile,
  ImageDimensions,
  NovelIndexBlock,
} from '@moelian/contracts/common';
import type {
  PublicChapterContent,
  PublicChapterMangaPage,
  PublicChapterNovelBlock,
} from '@moelian/contracts/public';
import type { Chapter, DbClient, DbTransactionClient } from '@moelian/db';
import {
  containsFilter,
  ContentType,
  isUniqueConstraintError,
  notFilter,
  Prisma,
  PublishStatus,
} from '@moelian/db';
import {
  extractChapterPrefix,
  extractFileStem,
  normalizeStoragePrefix,
  validateNovelIndexBlocks,
} from '@moelian/upload-engine/core';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { CHAPTER_WITH_WORK_INCLUDE, ChaptersMapper } from './chapters.mapper.ts';
import type { PublicChapterIndexItemRow } from './chapters.mapper.ts';
import { buildMangaPagesMetaFromUploads, parseMangaPagesMeta } from './manga-pages-meta.helper.ts';

type UploadedChapter = Pick<Chapter, 'page_count' | 'word_count'> & {
  product_id: number;
  uploader_id?: number;
  title?: string;
  publishAt?: Date;
};
type UploadTarget = Pick<Chapter, 'id' | 'title' | 'product_id' | 'published_at'>;

@Injectable()
export class ChaptersService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: ChaptersMapper,
    private readonly storage: ObjectStorageService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR)
    private readonly orchestrator: UploadStorageOrchestrator,
    private readonly worksService: WorksService,
    private readonly resourcesService: ResourcesService,
    private readonly resourceUrlService: ResourceUrlService,
    private readonly analyticsQueryService: AnalyticsQueryService,
  ) {}

  async getPublicContent(id: number): Promise<PublicChapterContent> {
    const chapter = await this.db.chapter.findFirst({
      where: {
        id,
        status: PublishStatus.Published,
        deleted_at: null,
        work: { deleted_at: null, status: PublishStatus.Published },
      },
      include: CHAPTER_WITH_WORK_INCLUDE,
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }

    const indexChapters = await this.listVisibleForWorkIndex(chapter.work_id);

    if (chapter.work.content_type === ContentType.Manga) {
      const resource = await this.resourcesService.requireActiveWithMangaMeta(chapter.product_id);
      const entries = await this.resourceUrlService.getDirAllObjectEntries(resource.key);
      const dimensionsByName = parseMangaPagesMeta(resource.mangaMeta?.pages_meta);
      const pages: Array<PublicChapterMangaPage> = entries.map((entry) => {
        const dims = dimensionsByName[entry.storageName];
        return dims
          ? { url: entry.url, width: dims.width, height: dims.height }
          : { url: entry.url };
      });
      return this.mapper.toPublicMangaContent(chapter, indexChapters, pages);
    }

    const resource = await this.resourcesService.requireActive(chapter.product_id);
    const resolvedBlocks = await this.readResolvedNovelBlocks(resource.key);
    const blocks: Array<PublicChapterNovelBlock> = resolvedBlocks.map((block) => {
      if (block.type === 'text') {
        return { type: 'text', content: block.content };
      }
      return block.width !== undefined && block.height !== undefined
        ? { type: 'img', url: block.url, width: block.width, height: block.height }
        : { type: 'img', url: block.url };
    });
    return this.mapper.toPublicNovelContent(chapter, indexChapters, blocks);
  }

  async listForAdmin(
    workId: number,
    query: AdminChapterListQuery,
  ): Promise<AdminChapterListOutput> {
    const work = await this.db.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: { id: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND');
    }

    const items = await this.db.chapter.findMany({
      where: {
        work_id: workId,
        deleted_at: null,
        status: query.status,
        title: containsFilter(query.q, 'insensitive'),
      },
      orderBy: [{ sort_order: query.order }, { id: query.order }],
    });

    const visits = await this.analyticsQueryService.chapterVisitCounts(
      items.map((item) => item.id),
    );
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item, visits.get(item.id) ?? 0)),
      total: items.length,
    };
  }

  async preview(id: number): Promise<AdminChapterPreviewOutput> {
    const chapter = await this.db.chapter.findFirst({
      where: {
        id,
        deleted_at: null,
        work: { deleted_at: null },
      },
      include: CHAPTER_WITH_WORK_INCLUDE,
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }

    if (chapter.work.content_type === ContentType.Manga) {
      const resource = await this.resourcesService.requireActiveWithMangaMeta(chapter.product_id);
      const pages = await this.readMangaPreviewPages(resource.key, resource.mangaMeta?.pages_meta);
      return this.mapper.toAdminMangaPreview(chapter, resource.id, pages);
    }

    const resource = await this.resourcesService.requireActive(chapter.product_id);
    const blocks = await this.readResolvedNovelBlocks(resource.key);
    return this.mapper.toAdminNovelPreview(chapter, blocks);
  }

  /** 更新章节标题，持 Work FOR UPDATE 锁与活跃重名互斥。 */
  async update(id: number, input: AdminChapterUpdateBody): Promise<void> {
    try {
      await this.db.$transaction(async (tx) => {
        const chapter = await tx.chapter.findFirst({
          where: { id, deleted_at: null },
          select: { id: true, work_id: true },
        });
        if (!chapter) {
          throw new AppError('NOT_FOUND');
        }

        if (!(await this.worksService.lockWorkInTx(chapter.work_id, tx))) {
          throw new AppError('NOT_FOUND');
        }
        await this.worksService.assertOfficialWorkMutationInTx(tx, chapter.work_id);

        const current = await tx.chapter.findFirst({
          where: { id, deleted_at: null },
          select: { id: true, title: true, status: true },
        });
        if (!current) {
          throw new AppError('NOT_FOUND');
        }

        if (current.title !== input.title)
          await this.assertChapterTitleAvailable(tx, chapter.work_id, input.title, id);

        await tx.chapter.update({
          where: { id },
          data: { title: input.title },
        });

        if (current.title !== input.title && current.status === PublishStatus.Published) {
          await this.worksService.touchPublishedWorksUpdatedAtInTx([chapter.work_id], tx);
        }
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('CHAPTER_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async reorder(workId: number, chapterIds: Array<number>): Promise<void> {
    await this.db.$transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }
      await this.worksService.assertOfficialWorkMutationInTx(tx, workId);

      const activeRows = await tx.chapter.findMany({
        where: { work_id: workId, deleted_at: null },
        select: { id: true, status: true },
        orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      });
      const expectedSet = new Set(chapterIds);
      if (
        chapterIds.length !== expectedSet.size ||
        activeRows.length !== expectedSet.size ||
        activeRows.some((row) => !expectedSet.has(row.id))
      ) {
        throw new AppError('CHAPTER_ORDER_STALE');
      }

      const now = new Date();
      const values = chapterIds.map(
        (chapterId, index) => Prisma.sql`(${chapterId}::integer, ${index + 1}::integer)`,
      );
      await tx.$executeRaw(Prisma.sql`
        UPDATE "Chapter" AS c
        SET "sort_order" = v.ord, "updated_at" = ${now}
        FROM (VALUES ${Prisma.join(values)}) AS v(id, ord)
        WHERE c."id" = v.id AND c."work_id" = ${workId} AND c."deleted_at" IS NULL
      `);

      const publishedBefore = activeRows
        .filter((row) => row.status === PublishStatus.Published)
        .map((row) => row.id);
      const publishedIdSet = new Set(publishedBefore);
      const publishedAfter = chapterIds.filter((chapterId) => publishedIdSet.has(chapterId));
      if (publishedBefore.some((chapterId, index) => publishedAfter[index] !== chapterId)) {
        await this.worksService.touchPublishedWorksUpdatedAtInTx([workId], tx, now);
      }
    });
  }

  async batchUpdateStatus(
    workId: number,
    input: AdminChapterBatchStatusBody,
  ): Promise<AdminChapterStatusMutationOutput> {
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }
      await this.worksService.assertOfficialWorkMutationInTx(tx, workId);

      const targets = await tx.chapter.findMany({
        where: {
          id: { in: input.chapterIds },
          work_id: workId,
          deleted_at: null,
        },
        select: { id: true, status: true, product_id: true, published_at: true },
      });
      if (targets.length !== input.chapterIds.length) {
        throw new AppError('NOT_FOUND', '部分章节不存在或不属于当前作品');
      }

      if (input.status === PublishStatus.Published) {
        if (targets.some((chapter) => chapter.product_id === null)) {
          throw new AppError('RESOURCE_NOT_READY');
        }
        const toPublish = targets.filter((chapter) => chapter.status !== PublishStatus.Published);
        await this.publishChaptersInTx(toPublish, now, tx);
        const sync = await this.worksService.syncAfterChapterMutationInTx(workId, tx, {
          publishWork: input.publishWork,
          now,
        });
        return {
          affectedCount: toPublish.length,
          skippedCount: targets.length - toPublish.length,
          ...sync,
        };
      }

      const toUnpublish = targets.filter((chapter) => chapter.status !== PublishStatus.Draft);
      if (toUnpublish.length > 0) {
        await tx.chapter.updateMany({
          where: { id: { in: toUnpublish.map((chapter) => chapter.id) } },
          data: { status: PublishStatus.Draft },
        });
      }
      const sync = await this.worksService.syncAfterChapterMutationInTx(workId, tx, { now });
      return {
        affectedCount: toUnpublish.length,
        skippedCount: targets.length - toUnpublish.length,
        ...sync,
      };
    });
  }

  async publishAll(
    workId: number,
    input: AdminChapterPublishAllBody,
  ): Promise<AdminChapterStatusMutationOutput> {
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }
      await this.worksService.assertOfficialWorkMutationInTx(tx, workId);

      const drafts = await tx.chapter.findMany({
        where: {
          work_id: workId,
          deleted_at: null,
          status: PublishStatus.Draft,
        },
        select: { id: true, product_id: true, published_at: true },
      });

      const ready = drafts.filter((chapter) => chapter.product_id !== null);
      const skippedCount = drafts.length - ready.length;
      await this.publishChaptersInTx(ready, now, tx);

      const sync = await this.worksService.syncAfterChapterMutationInTx(workId, tx, {
        publishWork: input.publishWork,
        now,
      });
      return {
        affectedCount: ready.length,
        skippedCount,
        ...sync,
      };
    });
  }

  async batchDelete(
    workId: number,
    input: AdminChapterBatchDeleteBody,
  ): Promise<AdminChapterBatchDeleteOutput> {
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }
      await this.worksService.assertOfficialWorkMutationInTx(tx, workId);

      const targets = await tx.chapter.findMany({
        where: {
          id: { in: input.chapterIds },
          work_id: workId,
          deleted_at: null,
        },
        select: { id: true, product_id: true },
      });
      if (targets.length !== input.chapterIds.length) {
        throw new AppError('NOT_FOUND', '部分章节不存在或不属于当前作品');
      }

      await tx.chapter.updateMany({
        where: { id: { in: targets.map((chapter) => chapter.id) } },
        data: {
          deleted_at: now,
          status: PublishStatus.Draft,
          product_id: null,
        },
      });
      await this.resourcesService.releaseInTx(
        targets.map((chapter) => chapter.product_id),
        tx,
        now,
      );

      const sync = await this.worksService.syncAfterChapterMutationInTx(workId, tx, { now });
      return {
        deletedCount: targets.length,
        ...sync,
      };
    });
  }

  /** 写时复制更新已入库小说章节正文索引，事务内严格持 Work -> Chapter 行锁防覆盖。 */
  async updateNovelIndex(
    id: number,
    input: AdminChapterUpdateNovelIndexBody,
  ): Promise<AdminChapterUpdateNovelIndexOutput> {
    const chapter = await this.db.chapter.findFirst({
      where: {
        id,
        deleted_at: null,
        work: { deleted_at: null },
      },
      select: {
        id: true,
        work_id: true,
        product_id: true,
        work: { select: { content_type: true, submitter_id: true } },
      },
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    this.worksService.assertOfficialWorkMutation(chapter.work.submitter_id);
    if (chapter.work.content_type !== ContentType.Novel) {
      throw new AppError('BAD_REQUEST', '仅小说章节支持在线编辑正文');
    }

    const currentResource = await this.resourcesService.requireActive(chapter.product_id);
    const oldPrefix = normalizeStoragePrefix(currentResource.key);
    const existingObjects = await this.storage.listDirectoryObjects(oldPrefix);
    const imageFiles: Array<{ name: string; size: number }> = [];
    const existingImageStems = new Set<string>();
    let imageBytes = 0;

    for (const object of existingObjects) {
      if (object.size <= 0 || !object.key.startsWith(oldPrefix)) continue;
      const relativeName = object.key.slice(oldPrefix.length);
      if (
        relativeName.length === 0 ||
        relativeName.includes('/') ||
        relativeName === NOVEL_INDEX_FILENAME
      ) {
        continue;
      }
      imageFiles.push({ name: relativeName, size: object.size });
      existingImageStems.add(extractFileStem(relativeName));
      imageBytes += object.size;
    }

    const existingDimensionsByStem = await this.readExistingNovelImageDimensions(oldPrefix);
    const blocksToPersist: Array<NovelIndexBlock> = input.blocks.map((block) => {
      if (block.type !== 'img') {
        return block;
      }
      const existingDims = existingDimensionsByStem.get(block.url);
      if (existingDims !== undefined) {
        return {
          type: 'img',
          url: block.url,
          width: existingDims.width,
          height: existingDims.height,
        };
      }
      return block.width !== undefined && block.height !== undefined
        ? { type: 'img', url: block.url, width: block.width, height: block.height }
        : { type: 'img', url: block.url };
    });

    const validated = validateNovelIndexBlocks(blocksToPersist, existingImageStems);
    if (!validated.valid) {
      throw new AppError('UPLOAD_PRODUCT_INVALID', validated.message);
    }

    const chapterScope = `chapter-${chapter.id}`;
    const newPrefix = extractChapterPrefix(ContentType.Novel, chapterScope, uuidv7());
    const totalBytes = validated.byteLength + imageBytes;
    const candidateId = await this.resourcesService.createProductCandidate(
      ContentType.Novel,
      newPrefix,
      totalBytes,
    );

    if (imageFiles.length > 0) {
      await this.resourcesService.copyToProductCandidate(candidateId, {
        sourcePrefix: oldPrefix,
        destinationPrefix: newPrefix,
        files: imageFiles.map((file) => ({
          sourceName: file.name,
          targetName: file.name,
          expectedSize: file.size,
        })),
      });
    }

    const written = await this.orchestrator.writeNovelIndex(
      newPrefix,
      blocksToPersist,
      existingImageStems,
    );
    if (!written.ok) {
      throw new AppError('UPLOAD_PRODUCT_INVALID', written.message);
    }

    await this.db.$transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(chapter.work_id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      await this.worksService.assertOfficialWorkMutationInTx(tx, chapter.work_id);
      await this.lockInTx(tx, id, chapter.work_id);

      const fresh = await tx.chapter.findFirst({
        where: { id, work_id: chapter.work_id, deleted_at: null },
        select: { id: true, product_id: true },
      });
      if (!fresh) {
        throw new AppError('NOT_FOUND');
      }
      if (fresh.product_id !== currentResource.id) {
        throw new AppError('UPLOAD_STATE_CONFLICT', '章节内容已被其他操作更新，请刷新后重试');
      }

      await this.resourcesService.validateAndActivateProductCandidateInTx(
        candidateId,
        newPrefix,
        totalBytes,
        tx,
      );
      await tx.chapter.update({
        where: { id },
        data: {
          product_id: candidateId,
          word_count: written.wordCount,
        },
      });
      await this.resourcesService.releaseInTx([currentResource.id], tx, new Date());
    });

    return {
      chapterId: id,
      wordCount: written.wordCount,
      productId: candidateId,
    };
  }

  async listReadableIdsForWork(workId: number): Promise<Array<{ id: number }>> {
    return this.db.chapter.findMany({
      where: {
        work_id: workId,
        status: PublishStatus.Published,
        deleted_at: null,
        product_id: { not: null },
      },
      orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
  }

  async lockInTx(tx: DbTransactionClient, chapterId: number, workId?: number): Promise<void> {
    if (workId !== undefined) {
      await tx.$queryRaw`
        SELECT "id" FROM "Chapter" WHERE "id" = ${chapterId} AND "work_id" = ${workId} FOR UPDATE
      `;
      return;
    }
    await tx.$queryRaw`SELECT "id" FROM "Chapter" WHERE "id" = ${chapterId} FOR UPDATE`;
  }

  async assertChapterTitleAvailable(
    tx: DbTransactionClient,
    workId: number,
    title: string,
    excludeId?: number,
  ) {
    if (
      await tx.chapter.count({
        where: { work_id: workId, deleted_at: null, title, id: notFilter(excludeId) },
      })
    )
      throw new AppError('CHAPTER_TITLE_CONFLICT');
  }
  async uploadTarget(
    tx: DbTransactionClient,
    workId: number,
    id: number,
    publishedOnly = false,
  ): Promise<UploadTarget> {
    const target = await tx.chapter.findFirst({
      where: {
        id,
        work_id: workId,
        deleted_at: null,
        status: publishedOnly ? PublishStatus.Published : undefined,
      },
      select: { id: true, title: true, product_id: true, published_at: true },
    });
    if (!target) throw new AppError('NOT_FOUND', '替换的目标章节不存在');
    return target;
  }
  async lockUploadTargetInTx(
    tx: DbTransactionClient,
    workId: number,
    id: number,
    originalProductId: number | null,
    publishedOnly = false,
  ) {
    await this.lockInTx(tx, id, workId);
    const target = await this.uploadTarget(tx, workId, id, publishedOnly);
    if (target.product_id !== originalProductId)
      throw new AppError('UPLOAD_STATE_CONFLICT', '目标章节内容已被其他操作更新，请刷新后重试');
    return target;
  }
  private async nextChapterOrderInTx(tx: DbTransactionClient, workId: number) {
    const last = await tx.chapter.aggregate({
      where: { work_id: workId, deleted_at: null },
      _max: { sort_order: true },
    });
    return (last._max.sort_order ?? 0) + 1;
  }

  async removeSubmissionChapterInTx(tx: DbTransactionClient, userId: number, chapterId: number) {
    const chapter = await tx.chapter.findFirst({
      where: {
        id: chapterId,
        deleted_at: null,
        work: { submitter_id: userId, blocked: false, deleted_at: null, review_state: 'Editing' },
      },
      select: {
        id: true,
        work_id: true,
        status: true,
        pending_product_id: true,
      },
    });
    if (!chapter) throw new AppError('BAD_REQUEST', '章节不存在或作品已送审');
    if (chapter.pending_product_id !== null) {
      await tx.chapter.update({
        where: { id: chapter.id },
        data: { pending_product_id: null, pending_page_count: null, pending_word_count: null },
      });
      return { id: chapter.work_id };
    }
    if (chapter.status !== PublishStatus.Draft)
      throw new AppError('BAD_REQUEST', '已发布章节只能替换或下架作品');
    await tx.chapter.update({
      where: { id: chapter.id },
      data: { deleted_at: new Date(), product_id: null },
    });
    return { id: chapter.work_id };
  }

  async saveSubmissionInTx(
    tx: DbTransactionClient,
    workId: number,
    target: UploadTarget | null,
    input: Omit<UploadedChapter, 'publishAt' | 'uploader_id'>,
  ) {
    if (!target?.published_at) return this.persistUploadInTx(tx, workId, target, input);
    await tx.chapter.update({
      where: { id: target.id },
      data: {
        pending_product_id: input.product_id,
        pending_page_count: input.page_count,
        pending_word_count: input.word_count,
      },
    });
    return {
      id: target.id,
      title: target.title,
      page_count: input.page_count,
      word_count: input.word_count,
    };
  }

  async saveUploadedInTx(
    tx: DbTransactionClient,
    workId: number,
    target: UploadTarget | null,
    input: UploadedChapter,
    order?: number,
  ) {
    const chapter = await this.persistUploadInTx(tx, workId, target, input, order);
    if (target && target.product_id !== input.product_id)
      await this.resourcesService.releaseInTx([target.product_id], tx);
    return chapter;
  }

  private async persistUploadInTx(
    tx: DbTransactionClient,
    workId: number,
    target: UploadTarget | null,
    input: UploadedChapter,
    order?: number,
  ) {
    const { publishAt, title = target?.title, ...content } = input;
    if (title === undefined) throw new AppError('BAD_REQUEST', '新建章节必须提供章节标题');
    if (title !== target?.title)
      await this.assertChapterTitleAvailable(tx, workId, title, target?.id);
    const data = {
      ...content,
      title,
      status: publishAt ? PublishStatus.Published : undefined,
      published_at: publishAt ? (target?.published_at ?? publishAt) : undefined,
    };
    if (target) {
      return tx.chapter.update({
        where: {
          id: target.id,
          work_id: workId,
          deleted_at: null,
          AND: { product_id: target.product_id },
        },
        data,
      });
    }
    return tx.chapter.create({
      data: {
        ...data,
        work_id: workId,
        sort_order: order ?? (await this.nextChapterOrderInTx(tx, workId)),
      },
    });
  }

  private async listVisibleForWorkIndex(workId: number): Promise<Array<PublicChapterIndexItemRow>> {
    return this.db.chapter.findMany({
      where: {
        work_id: workId,
        status: PublishStatus.Published,
        deleted_at: null,
      },
      orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        title: true,
        sort_order: true,
        page_count: true,
        word_count: true,
      },
    });
  }

  private async readMangaPreviewPages(
    resourceKey: string,
    rawPagesMeta: unknown,
  ): Promise<Array<AdminChapterPreviewMangaPage>> {
    const entries = await this.resourceUrlService.getDirAllObjectEntries(resourceKey, {
      thumbnailStyle: 'manga_thumb',
    });
    const dimensionsByName = parseMangaPagesMeta(rawPagesMeta);
    return entries.map((entry) => {
      const dims = dimensionsByName[entry.storageName];
      const page: AdminChapterPreviewMangaPage = {
        storageName: entry.storageName,
        url: entry.url,
        size: entry.size,
      };
      if (entry.thumbnailUrl) {
        page.thumbnailUrl = entry.thumbnailUrl;
      }
      if (dims) {
        page.width = dims.width;
        page.height = dims.height;
      }
      return page;
    });
  }

  mangaPagesMetaFromUploads(files: Array<ChapterUploadFile>) {
    return buildMangaPagesMetaFromUploads(files);
  }

  async previewProduct(productId: number, contentType: ContentType) {
    if (contentType === ContentType.Manga) {
      const resource = await this.resourcesService.requireActiveWithMangaMeta(productId);
      const pages = await this.readMangaPreviewPages(resource.key, resource.mangaMeta?.pages_meta);
      return pages.map((page) => ({ type: 'img' as const, url: page.url }));
    }
    const resource = await this.resourcesService.requireActive(productId);
    return this.readResolvedNovelBlocks(resource.key);
  }

  async publishPendingChaptersInTx(tx: DbTransactionClient, workId: number, now: Date) {
    const chapters = await tx.chapter.findMany({
      where: { work_id: workId, deleted_at: null },
      select: {
        id: true,
        status: true,
        product_id: true,
        pending_product_id: true,
        pending_page_count: true,
        pending_word_count: true,
        published_at: true,
      },
    });
    for (const chapter of chapters) {
      if (chapter.pending_product_id !== null) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按章应用待审替换
        await tx.chapter.update({
          where: { id: chapter.id },
          data: {
            product_id: chapter.pending_product_id,
            page_count: chapter.pending_page_count,
            word_count: chapter.pending_word_count,
            pending_product_id: null,
            pending_page_count: null,
            pending_word_count: null,
            status: PublishStatus.Published,
            published_at: chapter.published_at ?? now,
          },
        });
        continue;
      }
      if (chapter.status === PublishStatus.Draft && chapter.product_id !== null) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按章发布草稿
        await tx.chapter.update({
          where: { id: chapter.id },
          data: { status: PublishStatus.Published, published_at: now },
        });
      }
    }
    await this.worksService.assertHasPublishedChapter(tx, workId);
    return chapters.some(
      (chapter) => chapter.status === PublishStatus.Draft && chapter.product_id !== null,
    );
  }

  async readResolvedNovelBlocks(
    resourceKey: string,
  ): Promise<Array<AdminChapterPreviewNovelBlock>> {
    const prefix = normalizeStoragePrefix(resourceKey);
    const [rawText, urlEntries] = await Promise.all([
      this.readNovelIndexText(`${prefix}${NOVEL_INDEX_FILENAME}`),
      this.resourceUrlService.getDirAllObjectUrlMap(resourceKey, { style: 'novel_img' }),
    ]);

    let parsedBlocks;
    try {
      parsedBlocks = ReadableNovelIndexSchema.parse(JSON.parse(rawText));
    } catch {
      throw new AppError('RESOURCE_NOT_READY', '小说正文索引损坏或不可读');
    }

    const urlMap = new Map(urlEntries.map((entry) => [entry.key, entry.url]));
    return parsedBlocks.map((block) => {
      if (block.type === 'text') {
        return { type: 'text', content: block.content };
      }
      const hasDimensions = block.width !== undefined && block.height !== undefined;
      const resolvedUrl = urlMap.get(block.url);
      if (resolvedUrl) {
        return hasDimensions
          ? {
              type: 'img',
              url: resolvedUrl,
              imageKey: block.url,
              width: block.width,
              height: block.height,
            }
          : { type: 'img', url: resolvedUrl, imageKey: block.url };
      }
      if (NOVEL_LEGACY_IMAGE_URL_PATTERN.test(block.url)) {
        return hasDimensions
          ? { type: 'img', url: block.url, width: block.width, height: block.height }
          : { type: 'img', url: block.url };
      }
      throw new AppError('RESOURCE_NOT_READY', '小说插图资源缺失');
    });
  }

  private async readExistingNovelImageDimensions(
    prefix: string,
  ): Promise<Map<string, ImageDimensions>> {
    const dimensionsByStem = new Map<string, ImageDimensions>();
    const rawText = await this.storage.readTextObject(
      `${prefix}${NOVEL_INDEX_FILENAME}`,
      NOVEL_INDEX_MAX_BYTES,
    );
    if (rawText === null) {
      return dimensionsByStem;
    }
    try {
      const parsed = ReadableNovelIndexSchema.safeParse(JSON.parse(rawText));
      if (!parsed.success) {
        return dimensionsByStem;
      }
      for (const block of parsed.data) {
        if (
          block.type === 'img' &&
          block.width !== undefined &&
          block.height !== undefined &&
          !dimensionsByStem.has(block.url)
        ) {
          dimensionsByStem.set(block.url, { width: block.width, height: block.height });
        }
      }
    } catch {
      // pass
    }
    return dimensionsByStem;
  }

  private async readNovelIndexText(key: string): Promise<string> {
    const rawText = await this.storage.readTextObject(key, NOVEL_INDEX_MAX_BYTES);
    if (rawText === null) {
      throw new AppError('RESOURCE_NOT_READY', '小说正文索引缺失');
    }
    return rawText;
  }

  private async publishChaptersInTx(
    chapters: Array<{ id: number; published_at: Date | null }>,
    now: Date,
    tx: DbTransactionClient,
  ): Promise<void> {
    if (chapters.length === 0) return;
    const firstTimeIds = chapters
      .filter((chapter) => chapter.published_at === null)
      .map((chapter) => chapter.id);
    const republishIds = chapters
      .filter((chapter) => chapter.published_at !== null)
      .map((chapter) => chapter.id);

    if (firstTimeIds.length > 0) {
      await tx.chapter.updateMany({
        where: { id: { in: firstTimeIds } },
        data: { status: PublishStatus.Published, published_at: now },
      });
    }
    if (republishIds.length > 0) {
      await tx.chapter.updateMany({
        where: { id: { in: republishIds } },
        data: { status: PublishStatus.Published },
      });
    }
  }
}
