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
import type { ImageDimensions, NovelIndexBlock } from '@moelian/contracts/common';
import {
  ContentType,
  extractFileStem,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NOVEL_LEGACY_IMAGE_URL_PATTERN,
  PublishStatus,
  ReadableNovelIndexSchema,
} from '@moelian/contracts/common';
import type {
  PublicChapterContent,
  PublicChapterMangaPage,
  PublicChapterNovelBlock,
} from '@moelian/contracts/public';
import type { DbClient, DbTransactionClient, Models, Scalars, Shape } from '@moelian/db';
import {
  and,
  isUniqueConstraintError,
  notDeleted,
  optionalFilters,
  pgDateParam,
  pgIntArrayParam,
  toContainsIlikePattern,
} from '@moelian/db';
import {
  extractChapterPrefix,
  normalizeStoragePrefix,
  validateNovelIndexBlocks,
} from '@moelian/upload-engine/core';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import type { PublicChapterIndexItemRow } from './chapters.helper.ts';
import {
  createChapterWithWorkFragment,
  createPublicChapterIndexFragment,
} from './chapters.helper.ts';
import { ChaptersMapper } from './chapters.mapper.ts';
import { parseMangaPagesMeta } from './manga-pages-meta.helper.ts';

export type CreateUploadedChapterInput = Shape<
  Models.public_Chapter,
  { '+': 'work_id' | 'title' | 'sort_order' | 'page_count' | 'word_count' }
> & {
  product_id: number;
  uploader_id: number;
  status?: PublishStatus;
  published_at?: Date | null;
};

export type ReplaceUploadedChapterInput = Shape<
  Models.public_Chapter,
  { '+': 'title' | 'page_count' | 'word_count' }
> & {
  product_id: number;
  uploader_id: number;
  status?: PublishStatus;
  published_at?: Date | null;
};

@Injectable()
export class ChaptersService {
  private readonly withChapterWork;
  private readonly withPublicIndexItem;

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
  ) {
    this.withChapterWork = createChapterWithWorkFragment(this.db);
    this.withPublicIndexItem = createPublicChapterIndexFragment(this.db);
  }

  async getPublicContent(id: number): Promise<PublicChapterContent> {
    const chapter = await this.db.orm.public.Chapter.with(notDeleted)
      .where((c) =>
        and(
          c.id.eq(id),
          c.status.eq(PublishStatus.Published),
          c.work.some({ deleted_at: null, status: PublishStatus.Published }),
        ),
      )
      .with(this.withChapterWork)
      .first();
    if (!chapter?.work) {
      throw new AppError('NOT_FOUND');
    }
    const chapterWithWork = { ...chapter, work: chapter.work };

    const indexChapters = await this.listVisibleForWorkIndex(chapter.work_id);

    if (chapterWithWork.work.content_type === ContentType.Manga) {
      const resource = await this.resourcesService.requireActiveWithMangaMeta(chapter.product_id);
      const entries = await this.resourceUrlService.getDirAllObjectEntries(resource.key);
      const dimensionsByName = parseMangaPagesMeta(resource.mangaMeta?.pages_meta);
      const pages: Array<PublicChapterMangaPage> = entries.map((entry) => {
        const dims = dimensionsByName[entry.storageName];
        return dims
          ? { url: entry.url, width: dims.width, height: dims.height }
          : { url: entry.url };
      });
      return this.mapper.toPublicMangaContent(chapterWithWork, indexChapters, pages);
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
    return this.mapper.toPublicNovelContent(chapterWithWork, indexChapters, blocks);
  }

  async listForAdmin(
    workId: number,
    query: AdminChapterListQuery,
  ): Promise<AdminChapterListOutput> {
    const work = await this.db.orm.public.Work.where({ id: workId })
      .with(notDeleted)
      .select('id')
      .first();
    if (!work) {
      throw new AppError('NOT_FOUND');
    }

    const keywordPattern =
      query.q !== undefined && query.q.length > 0 ? toContainsIlikePattern(query.q) : undefined;
    const items = await this.db.orm.public.Chapter.where({ work_id: workId })
      .with(notDeleted)
      .with(optionalFilters({ status: query.status }))
      .with((q) =>
        keywordPattern !== undefined ? q.where((c) => c.title.ilike(keywordPattern)) : undefined,
      )
      .orderBy(
        query.order === 'asc'
          ? [(c) => c.sort_order.asc(), (c) => c.id.asc()]
          : [(c) => c.sort_order.desc(), (c) => c.id.desc()],
      )
      .all();

    const visits = await this.analyticsQueryService.chapterVisitCounts(
      items.map((item) => item.id),
    );
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item, visits.get(item.id) ?? 0)),
      total: items.length,
    };
  }

  async preview(id: number): Promise<AdminChapterPreviewOutput> {
    const chapter = await this.db.orm.public.Chapter.with(notDeleted)
      .where((c) => and(c.id.eq(id), c.work.some({ deleted_at: null })))
      .with(this.withChapterWork)
      .first();
    if (!chapter?.work) {
      throw new AppError('NOT_FOUND');
    }
    const chapterWithWork = { ...chapter, work: chapter.work };

    if (chapterWithWork.work.content_type === ContentType.Manga) {
      const resource = await this.resourcesService.requireActiveWithMangaMeta(chapter.product_id);
      const pages = await this.readMangaPreviewPages(resource.key, resource.mangaMeta?.pages_meta);
      return this.mapper.toAdminMangaPreview(chapterWithWork, resource.id, pages);
    }

    const resource = await this.resourcesService.requireActive(chapter.product_id);
    const blocks = await this.readResolvedNovelBlocks(resource.key);
    return this.mapper.toAdminNovelPreview(chapterWithWork, blocks);
  }

  /** 更新章节标题，持 Work FOR NO KEY UPDATE 锁与活跃重名互斥。 */
  async update(id: number, input: AdminChapterUpdateBody): Promise<void> {
    try {
      await this.db.transaction(async (tx) => {
        const chapter = await tx.orm.public.Chapter.where({ id })
          .with(notDeleted)
          .select('id', 'work_id')
          .first();
        if (!chapter) {
          throw new AppError('NOT_FOUND');
        }

        if (!(await this.worksService.lockWorkInTx(chapter.work_id, tx))) {
          throw new AppError('NOT_FOUND');
        }

        const current = await tx.orm.public.Chapter.where({ id })
          .with(notDeleted)
          .select('id', 'title', 'status')
          .first();
        if (!current) {
          throw new AppError('NOT_FOUND');
        }

        if (current.title !== input.title) {
          const { count: duplicateCount } = await tx.orm.public.Chapter.where({
            work_id: chapter.work_id,
            title: input.title,
          })
            .with(notDeleted)
            .where((c) => c.id.neq(id))
            .aggregate((a) => ({ count: a.count() }));
          if (duplicateCount > 0) {
            throw new AppError('CHAPTER_TITLE_CONFLICT');
          }
        }

        await tx.orm.public.Chapter.where({ id }).updateFirst({ title: input.title });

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
    await this.db.transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }

      const activeRows = await tx.orm.public.Chapter.where({ work_id: workId })
        .with(notDeleted)
        .select('id', 'status')
        .orderBy([(c) => c.sort_order.asc(), (c) => c.id.asc()])
        .all();
      const expectedSet = new Set(chapterIds);
      if (
        chapterIds.length !== expectedSet.size ||
        activeRows.length !== expectedSet.size ||
        activeRows.some((row) => !expectedSet.has(row.id))
      ) {
        throw new AppError('CHAPTER_ORDER_STALE');
      }

      const now = new Date();
      const orders = chapterIds.map((_, index) => index + 1);
      await tx.execute(
        tx.raw.sql`
          UPDATE "Chapter" AS c
          SET "sort_order" = v.ord, "updated_at" = ${pgDateParam(now)}
          FROM unnest(${pgIntArrayParam(chapterIds)}, ${pgIntArrayParam(orders)}) AS v(id, ord)
          WHERE c."id" = v.id AND c."work_id" = ${workId} AND c."deleted_at" IS NULL
        `
          .affectedCount()
          .build(),
      );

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
    return this.db.transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }

      const targets = await tx.orm.public.Chapter.with(notDeleted)
        .where((c) => and(c.work_id.eq(workId), c.id.in(input.chapterIds)))
        .select('id', 'status', 'product_id', 'published_at')
        .all();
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
        const unpublishIds = toUnpublish.map((chapter) => chapter.id);
        await tx.orm.public.Chapter.where((c) => c.id.in(unpublishIds)).updateAndCount({
          status: PublishStatus.Draft,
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
    return this.db.transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }

      const drafts = await tx.orm.public.Chapter.where({
        work_id: workId,
        status: PublishStatus.Draft,
      })
        .with(notDeleted)
        .select('id', 'product_id', 'published_at')
        .all();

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
    return this.db.transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(workId, tx))) {
        throw new AppError('NOT_FOUND');
      }

      const targets = await tx.orm.public.Chapter.with(notDeleted)
        .where((c) => and(c.work_id.eq(workId), c.id.in(input.chapterIds)))
        .select('id', 'product_id')
        .all();
      if (targets.length !== input.chapterIds.length) {
        throw new AppError('NOT_FOUND', '部分章节不存在或不属于当前作品');
      }

      const targetIds = targets.map((chapter) => chapter.id);
      await tx.orm.public.Chapter.where((c) => c.id.in(targetIds)).updateAndCount({
        deleted_at: now,
        status: PublishStatus.Draft,
        product_id: null,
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
    const chapter = await this.db.orm.public.Chapter.with(notDeleted)
      .where((c) => and(c.id.eq(id), c.work.some({ deleted_at: null })))
      .select('id', 'work_id', 'product_id')
      .include('work', (work) => work.select('content_type'))
      .first();
    if (!chapter?.work) {
      throw new AppError('NOT_FOUND');
    }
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

    await this.db.transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(chapter.work_id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      await this.lockInTx(tx, id, chapter.work_id);

      const fresh = await tx.orm.public.Chapter.where({ id, work_id: chapter.work_id })
        .with(notDeleted)
        .select('id', 'product_id', 'status')
        .first();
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
      await tx.orm.public.Chapter.where({ id }).updateFirst({
        product_id: candidateId,
        word_count: written.wordCount,
      });
      const now = new Date();
      if (fresh.status === PublishStatus.Published) {
        await this.worksService.syncAfterChapterMutationInTx(chapter.work_id, tx, { now });
      }
      await this.resourcesService.releaseInTx([currentResource.id], tx, now);
    });

    return {
      chapterId: id,
      wordCount: written.wordCount,
      productId: candidateId,
    };
  }

  async listReadableIdsForWork(workId: number): Promise<Array<{ id: number }>> {
    return this.db.orm.public.Chapter.with(notDeleted)
      .where((c) =>
        and(c.work_id.eq(workId), c.status.eq(PublishStatus.Published), c.product_id.isNotNull()),
      )
      .orderBy([(c) => c.sort_order.asc(), (c) => c.id.asc()])
      .select('id')
      .all();
  }

  async lockInTx(tx: DbTransactionClient, chapterId: number, workId?: number): Promise<void> {
    await tx.orm.public.Chapter.where(
      workId !== undefined ? { id: chapterId, work_id: workId } : { id: chapterId },
    )
      .select('id')
      .forNoKeyUpdate()
      .first();
  }

  async createUploadedInTx(
    input: CreateUploadedChapterInput,
    tx: DbTransactionClient,
  ): Promise<Scalars<Models.public_Chapter>> {
    return tx.orm.public.Chapter.create({
      ...input,
      status: input.status ?? PublishStatus.Draft,
      published_at: input.published_at ?? null,
    });
  }

  async replaceUploadedContentInTx(
    id: number,
    input: ReplaceUploadedChapterInput,
    tx: DbTransactionClient,
  ): Promise<Scalars<Models.public_Chapter>> {
    const updated = await tx.orm.public.Chapter.where({ id }).updateFirst(input);
    if (!updated) {
      throw new AppError('NOT_FOUND');
    }
    return updated;
  }

  private async listVisibleForWorkIndex(workId: number): Promise<Array<PublicChapterIndexItemRow>> {
    return this.db.orm.public.Chapter.where({
      work_id: workId,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .orderBy([(c) => c.sort_order.asc(), (c) => c.id.asc()])
      .with(this.withPublicIndexItem)
      .all();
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

  private async readResolvedNovelBlocks(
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
      await tx.orm.public.Chapter.where((c) => c.id.in(firstTimeIds)).updateAndCount({
        status: PublishStatus.Published,
        published_at: now,
      });
    }
    if (republishIds.length > 0) {
      await tx.orm.public.Chapter.where((c) => c.id.in(republishIds)).updateAndCount({
        status: PublishStatus.Published,
      });
    }
  }
}
