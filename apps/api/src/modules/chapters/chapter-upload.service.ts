import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import type { ResourceWithMangaMeta } from '#modules/resources/resources.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminChapterInitMangaPagesUploadBody,
  AdminChapterInitMangaPagesUploadOutput,
  AdminChapterUpdateMangaPagesBody,
  AdminChapterUpdateMangaPagesOutput,
  AdminChapterUploadCommitBody,
  AdminChapterUploadCommitOutput,
  AdminChapterUploadInitBody,
  AdminChapterUploadInitOutput,
  AdminChapterUploadPresignBody,
  AdminChapterUploadPresignOutput,
} from '@moelian/contracts/admin';
import {
  extractFileExtension,
  extractFileStem,
  isAllowedMangaExt,
  isValidChapterUploadStorageName,
  UPLOAD_LIMITS,
  validateChapterUploadManifest,
} from '@moelian/contracts/common';
import type { Chapter, DbClient, Resource, Work } from '@moelian/db';
import {
  ContentType,
  isUniqueConstraintError,
  notFilter,
  PublishStatus,
  ResourceStatus,
} from '@moelian/db';
import {
  extractChapterPrefix,
  formatMangaPageName,
  normalizeStoragePrefix,
} from '@moelian/upload-engine/core';
import type { PromoteFileMapping } from '@moelian/upload-engine/core';
import type { ExpectedStorageFile, UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { ChaptersService } from './chapters.service.ts';
import {
  buildMangaPagesMetaFromEditPlan,
  buildMangaPagesMetaFromUploads,
  parseMangaPagesMeta,
} from './manga-pages-meta.helper.ts';

@Injectable()
export class ChapterUploadService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly worksService: WorksService,
    private readonly chaptersService: ChaptersService,
    private readonly resourcesService: ResourcesService,
    private readonly storage: ObjectStorageService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR)
    private readonly orchestrator: UploadStorageOrchestrator,
  ) {}

  async initUpload(
    workId: number,
    body: AdminChapterUploadInitBody,
  ): Promise<AdminChapterUploadInitOutput> {
    const work = await this.requireActiveWork(workId);
    const manifest = validateChapterUploadManifest(work.content_type, body.files);
    if (!manifest.valid) {
      throw new AppError('BAD_REQUEST', manifest.issues[0]?.message ?? '上传文件清单无效');
    }

    let originalProductId: number | null = null;
    if (body.targetChapterId !== undefined) {
      const target = await this.db.chapter.findFirst({
        where: { id: body.targetChapterId, work_id: work.id, deleted_at: null },
        select: { id: true, title: true, product_id: true },
      });
      if (!target) {
        throw new AppError('NOT_FOUND', '替换的目标章节不存在');
      }
      originalProductId = target.product_id;
      if (body.title !== undefined && body.title !== target.title) {
        await this.assertNoDuplicateChapterTitle(work.id, body.title, target.id);
      }
    } else if (body.title !== undefined) {
      await this.assertNoDuplicateChapterTitle(work.id, body.title);
    }

    const prefix = extractChapterPrefix(work.content_type, `work-${work.id}`, uuidv7());
    const files = await Promise.all(
      body.files.map(async (file) => ({
        storageName: file.storageName,
        size: file.size,
        url: await this.signUploadKey(`${prefix}${file.storageName}`),
      })),
    );
    const resourceId = await this.resourcesService.createProductCandidate(
      work.content_type,
      prefix,
      manifest.totalBytes,
    );

    return {
      resourceId,
      originalProductId,
      files,
    };
  }

  async presignUpload(
    workId: number,
    resourceId: number,
    body: AdminChapterUploadPresignBody,
  ): Promise<AdminChapterUploadPresignOutput> {
    const work = await this.requireActiveWork(workId);
    for (const storageName of body.storageNames) {
      if (!isValidChapterUploadStorageName(work.content_type, storageName)) {
        throw new AppError(
          'BAD_REQUEST',
          work.content_type === ContentType.Manga
            ? '漫画章节仅允许受支持格式的连续页码文件名'
            : '小说章节仅允许 index.json 及受支持格式的插图文件名',
        );
      }
    }

    const { resource, prefix } = await this.requireOwnedPendingCandidate(work, resourceId);
    await this.resourcesService.touchProductCandidate(resource.id);

    const files = await Promise.all(
      body.storageNames.map(async (storageName) => ({
        storageName,
        url: await this.signUploadKey(`${prefix}${storageName}`),
      })),
    );

    return {
      resourceId: resource.id,
      files,
    };
  }

  /** 校验直传对象并按 Work -> Chapter 锁序原子启用 Resource、落库章节及释放旧产物。 */
  async commitUpload(
    workId: number,
    resourceId: number,
    body: AdminChapterUploadCommitBody,
    uploaderId: number,
  ): Promise<AdminChapterUploadCommitOutput> {
    const work = await this.requireActiveWork(workId);
    const manifest = validateChapterUploadManifest(work.content_type, body.files);
    if (!manifest.valid) {
      throw new AppError('BAD_REQUEST', manifest.issues[0]?.message ?? '上传文件清单无效');
    }

    const { resource, prefix } = await this.requireOwnedPendingCandidate(work, resourceId);
    if (resource.size !== BigInt(manifest.totalBytes)) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传文件总大小与初始化会话不一致');
    }

    const verification = await this.orchestrator.verifyChapterObjects({
      prefix,
      contentType: work.content_type,
      files: body.files.map((file) => ({ name: file.storageName, size: file.size })),
    });
    if (!verification.ok) {
      throw new AppError('UPLOAD_PRODUCT_INVALID', verification.message);
    }

    try {
      return await this.db.$transaction(async (tx) => {
        if (!(await this.worksService.lockWorkInTx(workId, tx))) {
          throw new AppError('NOT_FOUND', '目标作品不存在');
        }

        const freshWork = await tx.work.findFirst({
          where: { id: workId, deleted_at: null },
          select: {
            id: true,
            content_type: true,
            status: true,
            last_chapter_published_at: true,
          },
        });
        if (!freshWork) {
          throw new AppError('NOT_FOUND', '目标作品不存在');
        }
        if (freshWork.content_type !== work.content_type) {
          throw new AppError('UPLOAD_STATE_CONFLICT', '作品内容类型已变更，请重新上传');
        }

        const now = new Date();
        let target: Pick<Chapter, 'id' | 'title' | 'product_id' | 'published_at'> | null = null;
        if (body.targetChapterId !== undefined) {
          await this.chaptersService.lockInTx(tx, body.targetChapterId, freshWork.id);
          target = await tx.chapter.findFirst({
            where: { id: body.targetChapterId, work_id: freshWork.id, deleted_at: null },
            select: { id: true, title: true, product_id: true, published_at: true },
          });
          if (!target) {
            throw new AppError('NOT_FOUND', '替换的目标章节不存在');
          }
          const expectedOriginalProductId = body.originalProductId ?? null;
          if (target.product_id !== expectedOriginalProductId) {
            throw new AppError(
              'UPLOAD_STATE_CONFLICT',
              '目标章节内容已被其他操作更新，请刷新后重试',
            );
          }
        }

        // 单章替换未显式指定新标题时保留目标章节最新标题，避免覆盖并发重命名。
        const resolvedTitle = target !== null ? (body.title ?? target.title) : body.title;
        if (resolvedTitle === undefined) {
          throw new AppError('BAD_REQUEST', '新建章节必须提供章节标题');
        }

        const mangaPagesMeta =
          freshWork.content_type === ContentType.Manga
            ? buildMangaPagesMetaFromUploads(body.files)
            : undefined;

        // 先原子抢占候选产物再查重名，避免同 resourceId 并发提交被前驱建章结果遮蔽为重名冲突。
        await this.resourcesService.validateAndActivateProductCandidateInTx(
          resource.id,
          prefix,
          manifest.totalBytes,
          tx,
          undefined,
          mangaPagesMeta,
        );

        if (target === null || target.title !== resolvedTitle) {
          const duplicateCount = await tx.chapter.count({
            where: {
              work_id: freshWork.id,
              title: resolvedTitle,
              deleted_at: null,
              id: notFilter(target?.id),
            },
          });
          if (duplicateCount > 0) {
            throw new AppError('CHAPTER_TITLE_CONFLICT');
          }
        }

        const nextChapterStatus = body.autoPublish ? PublishStatus.Published : undefined;
        const nextChapterPublishedAt = body.autoPublish ? (target?.published_at ?? now) : undefined;

        let chapter: Chapter;
        if (target) {
          chapter = await this.chaptersService.replaceUploadedContentInTx(
            target.id,
            {
              title: resolvedTitle,
              product_id: resource.id,
              uploader_id: uploaderId,
              page_count: verification.pageCount,
              word_count: verification.wordCount,
              status: nextChapterStatus,
              published_at: nextChapterPublishedAt,
            },
            tx,
          );
          await this.resourcesService.releaseInTx([target.product_id], tx, now);
        } else {
          const maxSort = await tx.chapter.aggregate({
            where: { work_id: freshWork.id, deleted_at: null },
            _max: { sort_order: true },
          });
          const nextSortOrder = (maxSort._max.sort_order ?? 0) + 1;
          chapter = await this.chaptersService.createUploadedInTx(
            {
              work_id: freshWork.id,
              title: resolvedTitle,
              sort_order: nextSortOrder,
              product_id: resource.id,
              uploader_id: uploaderId,
              page_count: verification.pageCount,
              word_count: verification.wordCount,
              status: nextChapterStatus,
              published_at: nextChapterPublishedAt,
            },
            tx,
          );
        }

        const sync = body.autoPublish
          ? await this.worksService.syncAfterChapterMutationInTx(freshWork.id, tx, {
              publishWork: body.publishWork,
              now,
            })
          : {
              workAutoUnpublished: false,
              workStatus: freshWork.status,
              lastChapterPublishedAt: freshWork.last_chapter_published_at
                ? freshWork.last_chapter_published_at.toISOString()
                : null,
            };

        return {
          chapterId: chapter.id,
          workId: freshWork.id,
          title: chapter.title,
          pageCount: chapter.page_count,
          wordCount: chapter.word_count,
          chapterStatus: chapter.status,
          ...sync,
        };
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('CHAPTER_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async initMangaPagesUpload(
    chapterId: number,
    body: AdminChapterInitMangaPagesUploadBody,
  ): Promise<AdminChapterInitMangaPagesUploadOutput> {
    const chapter = await this.requireActiveMangaChapter(chapterId);
    const currentResource = await this.requireActiveProductResource(chapter.product_id);
    if (currentResource.id !== body.originalProductId) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '章节画页已被其他操作更新，请重新加载后再编辑');
    }

    const seenStems = new Set<string>();
    let totalBytes = 0;
    for (const file of body.files) {
      if (!isValidChapterUploadStorageName(ContentType.Manga, file.storageName)) {
        throw new AppError('BAD_REQUEST', '漫画画页仅允许受支持格式的 6 位页码文件名');
      }
      const lowerStem = extractFileStem(file.storageName).toLowerCase();
      if (seenStems.has(lowerStem)) {
        throw new AppError('BAD_REQUEST', '待上传画页页码不能重复');
      }
      seenStems.add(lowerStem);
      totalBytes += file.size;
    }
    if (totalBytes > UPLOAD_LIMITS.MAX_BATCH_BYTES) {
      throw new AppError('BAD_REQUEST', '单章画页总大小超出允许上限');
    }

    const prefix = extractChapterPrefix(ContentType.Manga, `chapter-${chapter.id}`, uuidv7());
    const files = await Promise.all(
      body.files.map(async (file) => ({
        storageName: file.storageName,
        size: file.size,
        url: await this.signUploadKey(`${prefix}${file.storageName}`),
      })),
    );
    const resourceId = await this.resourcesService.createProductCandidate(
      ContentType.Manga,
      prefix,
      totalBytes,
    );

    return {
      resourceId,
      files,
    };
  }

  /** 写时复制更新漫画单话画页：保留页服务端拷贝，新增页复用已直传槽位，事务内持 Work -> Chapter 锁切换。 */
  async updateMangaPages(
    chapterId: number,
    body: AdminChapterUpdateMangaPagesBody,
    uploaderId: number,
  ): Promise<AdminChapterUpdateMangaPagesOutput> {
    const chapter = await this.requireActiveMangaChapter(chapterId);
    const currentResource = await this.requireActiveProductResourceWithMeta(chapter.product_id);
    if (currentResource.id !== body.originalProductId) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '章节画页已被其他操作更新，请重新加载后再编辑');
    }

    const existingDimensionsByName = parseMangaPagesMeta(currentResource.mangaMeta?.pages_meta);
    const nextMangaPagesMeta = buildMangaPagesMetaFromEditPlan(
      body.pages,
      existingDimensionsByName,
    );

    const oldPrefix = normalizeStoragePrefix(currentResource.key);
    const existingObjects = await this.storage.listDirectoryObjects(oldPrefix);
    const existingSizeByName = new Map<string, number>();
    for (const object of existingObjects) {
      if (object.size <= 0 || !object.key.startsWith(oldPrefix)) continue;
      const relativeName = object.key.slice(oldPrefix.length);
      if (relativeName.length === 0 || relativeName.includes('/')) continue;
      existingSizeByName.set(relativeName, object.size);
    }

    const copyMappings: Array<PromoteFileMapping> = [];
    const uploadedFiles: Array<ExpectedStorageFile> = [];
    let copiedBytes = 0;
    let uploadedBytes = 0;

    for (let index = 0; index < body.pages.length; index += 1) {
      const page = body.pages[index];
      if (!page) continue;

      if (page.source === 'existing') {
        const existingSize = existingSizeByName.get(page.storageName);
        if (existingSize === undefined) {
          throw new AppError('UPLOAD_PRODUCT_INVALID', '部分原画页已不存在，请重新加载');
        }
        const ext = extractFileExtension(page.storageName);
        if (!isAllowedMangaExt(ext)) {
          throw new AppError('UPLOAD_PRODUCT_INVALID', '章节包含不支持的画页格式');
        }
        copyMappings.push({
          sourceName: page.storageName,
          targetName: formatMangaPageName(index, ext),
          expectedSize: existingSize,
        });
        copiedBytes += existingSize;
      } else {
        const ext = extractFileExtension(page.storageName);
        if (!isAllowedMangaExt(ext)) {
          throw new AppError('BAD_REQUEST', '新增画页格式不受支持');
        }
        const expectedTargetName = formatMangaPageName(index, ext);
        if (page.storageName !== expectedTargetName) {
          throw new AppError('BAD_REQUEST', '新增画页文件名与目标页序不匹配');
        }
        uploadedFiles.push({
          name: page.storageName,
          size: page.size,
        });
        uploadedBytes += page.size;
      }
    }

    const totalBytes = copiedBytes + uploadedBytes;
    if (totalBytes > UPLOAD_LIMITS.MAX_BATCH_BYTES) {
      throw new AppError('BAD_REQUEST', '单章画页总大小超出允许上限');
    }

    let candidateId: number;
    let newPrefix: string;
    let expectedCandidateSize: number;

    if (uploadedFiles.length > 0) {
      if (body.resourceId === undefined) {
        throw new AppError('BAD_REQUEST', '包含新增页面时必须提供上传会话 ID');
      }
      const owned = await this.requireOwnedChapterPendingCandidate(chapter.id, body.resourceId);
      if (owned.resource.size !== BigInt(uploadedBytes)) {
        throw new AppError('UPLOAD_STATE_CONFLICT', '新增画页总大小与上传会话不一致');
      }
      await this.resourcesService.touchProductCandidate(owned.resource.id);
      candidateId = owned.resource.id;
      newPrefix = owned.prefix;
      expectedCandidateSize = uploadedBytes;

      if (copyMappings.length > 0) {
        await this.resourcesService.copyToProductCandidate(candidateId, {
          sourcePrefix: oldPrefix,
          destinationPrefix: newPrefix,
          files: copyMappings,
          preExistingFiles: uploadedFiles,
        });
      } else {
        const verification = await this.orchestrator.verifyChapterObjects({
          prefix: newPrefix,
          contentType: ContentType.Manga,
          files: uploadedFiles,
        });
        if (!verification.ok) {
          throw new AppError('UPLOAD_PRODUCT_INVALID', verification.message);
        }
      }
    } else {
      newPrefix = extractChapterPrefix(ContentType.Manga, `chapter-${chapter.id}`, uuidv7());
      candidateId = await this.resourcesService.createProductCandidate(
        ContentType.Manga,
        newPrefix,
        copiedBytes,
      );
      expectedCandidateSize = copiedBytes;
      await this.resourcesService.copyToProductCandidate(candidateId, {
        sourcePrefix: oldPrefix,
        destinationPrefix: newPrefix,
        files: copyMappings,
      });
    }

    await this.db.$transaction(async (tx) => {
      if (!(await this.worksService.lockWorkInTx(chapter.work_id, tx))) {
        throw new AppError('NOT_FOUND');
      }
      await this.chaptersService.lockInTx(tx, chapter.id, chapter.work_id);

      const fresh = await tx.chapter.findFirst({
        where: { id: chapter.id, work_id: chapter.work_id, deleted_at: null },
        select: { id: true, product_id: true },
      });
      if (!fresh) {
        throw new AppError('NOT_FOUND');
      }
      if (fresh.product_id !== body.originalProductId) {
        throw new AppError('UPLOAD_STATE_CONFLICT', '章节画页已被其他操作更新，请重新加载后再编辑');
      }

      await this.resourcesService.validateAndActivateProductCandidateInTx(
        candidateId,
        newPrefix,
        expectedCandidateSize,
        tx,
        totalBytes,
        nextMangaPagesMeta,
      );
      await tx.chapter.update({
        where: { id: chapter.id },
        data: {
          product_id: candidateId,
          page_count: body.pages.length,
          uploader_id: uploaderId,
        },
      });
      await this.resourcesService.releaseInTx([currentResource.id], tx, new Date());
    });

    return {
      chapterId: chapter.id,
      pageCount: body.pages.length,
      productId: candidateId,
    };
  }

  private async requireActiveMangaChapter(
    chapterId: number,
  ): Promise<Pick<Chapter, 'id' | 'work_id' | 'product_id'>> {
    const chapter = await this.db.chapter.findFirst({
      where: {
        id: chapterId,
        deleted_at: null,
        work: { deleted_at: null },
      },
      select: {
        id: true,
        work_id: true,
        product_id: true,
        work: { select: { content_type: true } },
      },
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    if (chapter.work.content_type !== ContentType.Manga) {
      throw new AppError('BAD_REQUEST', '仅漫画章节支持在线整理画页');
    }
    return {
      id: chapter.id,
      work_id: chapter.work_id,
      product_id: chapter.product_id,
    };
  }

  private async requireActiveProductResource(productId: number | null): Promise<Resource> {
    if (productId === null) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    const resource = await this.resourcesService.findById(productId, ResourceStatus.Active);
    if (!resource) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    return resource;
  }

  private async requireActiveProductResourceWithMeta(
    productId: number | null,
  ): Promise<ResourceWithMangaMeta> {
    if (productId === null) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    const resource = await this.resourcesService.findByIdWithMangaMeta(
      productId,
      ResourceStatus.Active,
    );
    if (!resource) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    return resource;
  }

  private async requireOwnedChapterPendingCandidate(
    chapterId: number,
    resourceId: number,
  ): Promise<{ resource: Resource; prefix: string }> {
    const resource = await this.resourcesService.findById(resourceId);
    const expectedType = this.resourcesService.resolveExtractResourceType(ContentType.Manga);
    const expectedChapterPrefix = `${expectedType}/chapter-${chapterId}/`;

    if (
      !resource ||
      resource.status !== ResourceStatus.Pending ||
      resource.cleanup_claimed_at !== null ||
      resource.type !== expectedType ||
      !resource.key.endsWith('/')
    ) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传会话已失效或不属于当前章节，请重试保存');
    }

    let normalizedPrefix: string;
    try {
      normalizedPrefix = normalizeStoragePrefix(resource.key);
    } catch {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传会话已失效或不属于当前章节，请重试保存');
    }

    if (
      !normalizedPrefix.startsWith(expectedChapterPrefix) ||
      normalizedPrefix.length <= expectedChapterPrefix.length
    ) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传会话已失效或不属于当前章节，请重试保存');
    }

    return { resource, prefix: normalizedPrefix };
  }

  private async requireActiveWork(workId: number): Promise<Pick<Work, 'id' | 'content_type'>> {
    const work = await this.db.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: { id: true, content_type: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '目标作品不存在');
    }
    return work;
  }

  private async assertNoDuplicateChapterTitle(
    workId: number,
    title: string,
    excludeChapterId?: number,
  ): Promise<void> {
    const duplicateCount = await this.db.chapter.count({
      where: {
        work_id: workId,
        title,
        deleted_at: null,
        id: notFilter(excludeChapterId),
      },
    });
    if (duplicateCount > 0) {
      throw new AppError('CHAPTER_TITLE_CONFLICT');
    }
  }

  private async requireOwnedPendingCandidate(
    work: Pick<Work, 'id' | 'content_type'>,
    resourceId: number,
  ): Promise<{ resource: Resource; prefix: string }> {
    const resource = await this.resourcesService.findById(resourceId);
    const expectedType = this.resourcesService.resolveExtractResourceType(work.content_type);
    const expectedWorkPrefix = `${expectedType}/work-${work.id}/`;

    if (
      !resource ||
      resource.status !== ResourceStatus.Pending ||
      resource.cleanup_claimed_at !== null ||
      resource.type !== expectedType ||
      !resource.key.endsWith('/')
    ) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传会话已失效或不属于当前作品，请重新上传');
    }

    let normalizedPrefix: string;
    try {
      normalizedPrefix = normalizeStoragePrefix(resource.key);
    } catch {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传会话已失效或不属于当前作品，请重新上传');
    }

    if (
      !normalizedPrefix.startsWith(expectedWorkPrefix) ||
      normalizedPrefix.length <= expectedWorkPrefix.length
    ) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传会话已失效或不属于当前作品，请重新上传');
    }

    return { resource, prefix: normalizedPrefix };
  }

  private async signUploadKey(key: string): Promise<string> {
    const url = await this.storage.getPresignedUploadUrl(key);
    if (!url) {
      throw new Error('获取预签名上传链接失败');
    }
    return url;
  }
}
