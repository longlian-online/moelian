import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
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
} from '@moelian/contracts/common';
import type { Chapter, DbClient, Work } from '@moelian/db';
import { ContentType, isUniqueConstraintError } from '@moelian/db';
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

const workScope = (work: Pick<Work, 'id' | 'content_type'>) => ({
  contentType: work.content_type,
  owner: 'work-' + work.id,
});
const pageScope = (id: number) => ({ contentType: ContentType.Manga, owner: 'chapter-' + id });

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
    options?: { allowSubmission?: boolean },
  ): Promise<AdminChapterUploadInitOutput> {
    const work = await this.requireActiveWork(workId, options?.allowSubmission === true);
    this.resourcesService.validateUploadFiles(work.content_type, body.files);

    const target =
      body.targetChapterId === undefined
        ? null
        : await this.chaptersService.uploadTarget(this.db, work.id, body.targetChapterId);
    if (body.title !== undefined && body.title !== target?.title)
      await this.chaptersService.assertChapterTitleAvailable(
        this.db,
        work.id,
        body.title,
        target?.id,
      );
    const originalProductId = target?.product_id ?? null;
    const session = await this.resourcesService.startChapterUpload(workScope(work), body.files);
    return { ...session, originalProductId };
  }

  async presignUpload(
    workId: number,
    resourceId: number,
    body: AdminChapterUploadPresignBody,
    options?: { allowSubmission?: boolean },
  ): Promise<AdminChapterUploadPresignOutput> {
    const work = await this.requireActiveWork(workId, options?.allowSubmission === true);
    return this.resourcesService.renewChapterUpload(workScope(work), resourceId, body.storageNames);
  }

  /** 校验直传对象并按 Work -> Chapter 锁序原子启用 Resource、落库章节及释放旧产物。 */
  async commitUpload(
    workId: number,
    resourceId: number,
    body: AdminChapterUploadCommitBody,
    uploaderId: number,
  ): Promise<AdminChapterUploadCommitOutput> {
    const work = await this.requireActiveWork(workId);
    const totalBytes = this.resourcesService.validateUploadFiles(work.content_type, body.files);
    const { resource, prefix } = await this.resourcesService.requirePendingUpload(
      workScope(work),
      resourceId,
      totalBytes,
    );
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
        await this.worksService.assertOfficialWorkMutationInTx(tx, workId);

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
        const target =
          body.targetChapterId === undefined
            ? null
            : await this.chaptersService.lockUploadTargetInTx(
                tx,
                freshWork.id,
                body.targetChapterId,
                body.originalProductId ?? null,
              );
        const mangaPagesMeta =
          freshWork.content_type === ContentType.Manga
            ? buildMangaPagesMetaFromUploads(body.files)
            : undefined;

        // 先原子抢占候选产物再查重名，避免同 resourceId 并发提交被前驱建章结果遮蔽为重名冲突。
        await this.resourcesService.validateAndActivateProductCandidateInTx(
          resource.id,
          prefix,
          totalBytes,
          tx,
          { mangaPagesMeta },
        );

        const chapter = await this.chaptersService.saveUploadedInTx(tx, freshWork.id, target, {
          title: body.title,
          product_id: resource.id,
          uploader_id: uploaderId,
          page_count: verification.pageCount,
          word_count: verification.wordCount,
          publishAt: body.autoPublish ? now : undefined,
        });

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
    const currentResource = await this.resourcesService.requireActive(chapter.product_id);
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

    return this.resourcesService.startChapterUpload(pageScope(chapter.id), body.files);
  }

  /** 写时复制更新漫画单话画页：保留页服务端拷贝，新增页复用已直传槽位，事务内持 Work -> Chapter 锁切换。 */
  async updateMangaPages(
    chapterId: number,
    body: AdminChapterUpdateMangaPagesBody,
    uploaderId: number,
  ): Promise<AdminChapterUpdateMangaPagesOutput> {
    const chapter = await this.requireActiveMangaChapter(chapterId);
    const currentResource = await this.resourcesService.requireActiveWithMangaMeta(
      chapter.product_id,
    );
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
      const owned = await this.resourcesService.requirePendingUpload(
        pageScope(chapter.id),
        body.resourceId,
        uploadedBytes,
      );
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
      await this.worksService.assertOfficialWorkMutationInTx(tx, chapter.work_id);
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
        { finalSize: totalBytes, mangaPagesMeta: nextMangaPagesMeta },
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
        work: { select: { content_type: true, submitter_id: true } },
      },
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    this.worksService.assertOfficialWorkMutation(chapter.work.submitter_id);
    if (chapter.work.content_type !== ContentType.Manga) {
      throw new AppError('BAD_REQUEST', '仅漫画章节支持在线整理画页');
    }
    return {
      id: chapter.id,
      work_id: chapter.work_id,
      product_id: chapter.product_id,
    };
  }

  private async requireActiveWork(
    workId: number,
    allowSubmission = false,
  ): Promise<Pick<Work, 'id' | 'content_type'>> {
    const work = await this.db.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: { id: true, content_type: true, submitter_id: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '目标作品不存在');
    }
    if (!allowSubmission) this.worksService.assertOfficialWorkMutation(work.submitter_id);
    return work;
  }
}
