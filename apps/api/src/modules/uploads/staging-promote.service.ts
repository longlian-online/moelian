import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminStagingUnitBatchPromoteBody,
  AdminStagingUnitBatchPromoteOutput,
  AdminStagingUnitBatchPromoteResultItem,
  AdminStagingUnitPromoteBody,
  AdminStagingUnitPromoteOutput,
  AdminWorkChapterSync,
} from '@moelian/contracts/admin';
import type { Chapter, DbClient, DbTransactionClient } from '@moelian/db';
import {
  ContentType,
  isUniqueConstraintError,
  notFilter,
  PublishStatus,
  StagingUnitStatus,
} from '@moelian/db';
import {
  buildPromoteFilePlan,
  extractChapterPrefix,
  ManifestValidationError,
} from '@moelian/upload-engine/core';
import type { PromoteFilePlan } from '@moelian/upload-engine/core';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { assertStagingUnitReady, parseStagingFiles } from './staging-units.helper.ts';

interface PreparedPromoteStage {
  readonly plan: PromoteFilePlan;
  readonly candidateId: number;
  readonly finalPrefix: string;
  readonly resolvedWordCount: number | null;
}

const lockStagingUnitRow = async (tx: DbTransactionClient, id: string): Promise<void> => {
  await tx.$queryRaw`SELECT "id" FROM "StagingUnit" WHERE "id" = ${id}::uuid FOR UPDATE`;
};

@Injectable()
export class StagingPromoteService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly worksService: WorksService,
    private readonly chaptersService: ChaptersService,
    private readonly resourcesService: ResourcesService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR)
    private readonly orchestrator: UploadStorageOrchestrator,
  ) {}

  async promote(
    id: string,
    body: AdminStagingUnitPromoteBody,
  ): Promise<AdminStagingUnitPromoteOutput> {
    const prepared = await this.preparePromoteStage(id, body);
    return this.commitPromoteInTx(id, body, prepared);
  }

  async batchPromote(
    body: AdminStagingUnitBatchPromoteBody,
  ): Promise<AdminStagingUnitBatchPromoteOutput> {
    const work = await this.db.work.findFirst({
      where: { id: body.workId, deleted_at: null },
      select: { id: true, content_type: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '目标作品不存在');
    }

    const rows = await this.db.stagingUnit.findMany({
      where: { id: { in: body.units.map((item) => item.id) } },
    });
    const rowMap = new Map(rows.map((row) => [row.id, row]));
    const now = new Date();
    const batchTitles = new Set<string>();
    const resolvedItems: Array<{
      readonly title: string;
      readonly targetChapterId: number | null;
    }> = [];

    for (const item of body.units) {
      const row = rowMap.get(item.id);
      if (!row) {
        throw new AppError('NOT_FOUND', '部分暂存上传单元不存在');
      }
      if (row.content_type !== work.content_type) {
        throw new AppError('BAD_REQUEST', '暂存单元与目标作品内容类型不匹配');
      }
      assertStagingUnitReady(row, item.version, now);

      const resolvedTitle = item.title ?? row.title;
      if (batchTitles.has(resolvedTitle)) {
        throw new AppError('CHAPTER_TITLE_CONFLICT', '批量转正中存在重复章节标题');
      }
      batchTitles.add(resolvedTitle);
      resolvedItems.push({
        title: resolvedTitle,
        targetChapterId: row.work_id === work.id ? row.target_chapter_id : null,
      });
    }

    const existingChapters = await this.db.chapter.findMany({
      where: {
        work_id: work.id,
        deleted_at: null,
        title: { in: resolvedItems.map((item) => item.title) },
      },
      select: { id: true, title: true },
    });
    if (existingChapters.length > 0) {
      const existingByTitle = new Map(
        existingChapters.map((chapter) => [chapter.title, chapter.id]),
      );
      for (const item of resolvedItems) {
        const conflictChapterId = existingByTitle.get(item.title);
        if (conflictChapterId !== undefined && conflictChapterId !== item.targetChapterId) {
          throw new AppError('CHAPTER_TITLE_CONFLICT');
        }
      }
    }

    const promoted: Array<AdminStagingUnitBatchPromoteResultItem> = [];
    let lastSync: AdminWorkChapterSync = {
      workAutoUnpublished: false,
      workStatus: PublishStatus.Draft,
      lastChapterPublishedAt: null,
    };

    for (const [index, item] of body.units.entries()) {
      const isLast = index === body.units.length - 1;
      // oxlint-disable-next-line eslint/no-await-in-loop -- 严格按站务确认顺序逐话落库，保证 sort_order 递增且单话失败不回滚已完成章节
      const result = await this.promote(item.id, {
        version: item.version,
        workId: body.workId,
        title: item.title,
        autoPublish: body.autoPublish,
        publishWork: isLast ? body.publishWork : false,
      });
      promoted.push({
        unitId: result.unitId,
        chapterId: result.chapterId,
        title: result.title,
        pageCount: result.pageCount,
        wordCount: result.wordCount,
      });
      lastSync = {
        workAutoUnpublished: result.workAutoUnpublished,
        workStatus: result.workStatus,
        lastChapterPublishedAt: result.lastChapterPublishedAt,
      };
    }

    return {
      workId: body.workId,
      promoted,
      ...lastSync,
    };
  }

  private async preparePromoteStage(
    id: string,
    body: AdminStagingUnitPromoteBody,
  ): Promise<PreparedPromoteStage> {
    const unit = await this.db.stagingUnit.findUnique({ where: { id } });
    if (!unit) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }

    assertStagingUnitReady(unit, body.version, new Date());

    const work = await this.db.work.findFirst({
      where: { id: body.workId, deleted_at: null },
      select: { id: true, content_type: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '目标作品不存在');
    }
    if (work.content_type !== unit.content_type) {
      throw new AppError('BAD_REQUEST', '暂存单元与目标作品内容类型不匹配');
    }

    const files = parseStagingFiles(unit.files);
    let plan: PromoteFilePlan;
    try {
      plan = buildPromoteFilePlan(unit.content_type, files);
    } catch (error: unknown) {
      if (error instanceof ManifestValidationError) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', error.message, { cause: error });
      }
      throw error;
    }

    const finalPrefix = extractChapterPrefix(unit.content_type, unit.id, uuidv7());
    const candidateId = await this.resourcesService.createProductCandidate(
      unit.content_type,
      finalPrefix,
      plan.totalBytes,
    );
    const promoted = await this.resourcesService.copyToProductCandidate(candidateId, {
      sourcePrefix: unit.prefix,
      destinationPrefix: finalPrefix,
      files: plan.files,
    });

    let resolvedWordCount: number | null = null;
    if (unit.content_type === ContentType.Novel) {
      const finalCheck = await this.orchestrator.verifyStagingObjects({
        prefix: finalPrefix,
        contentType: ContentType.Novel,
        files: plan.files.map((file) => ({
          name: file.targetName,
          size: file.expectedSize,
        })),
        prefetchedObjects: promoted.objects,
      });
      if (!finalCheck.ok) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', finalCheck.message);
      }
      resolvedWordCount = finalCheck.wordCount;
    }

    return { plan, candidateId, finalPrefix, resolvedWordCount };
  }

  /** 严格按 Work -> StagingUnit -> Chapter 行锁序原子提交，并置 expires_at=now 进入 10 分钟宽限清理。 */
  private async commitPromoteInTx(
    id: string,
    body: AdminStagingUnitPromoteBody,
    prepared: PreparedPromoteStage,
  ): Promise<AdminStagingUnitPromoteOutput> {
    try {
      return await this.db.$transaction(async (tx) => {
        if (!(await this.worksService.lockWorkInTx(body.workId, tx))) {
          throw new AppError('NOT_FOUND', '目标作品不存在');
        }
        await lockStagingUnitRow(tx, id);

        const freshUnit = await tx.stagingUnit.findUnique({ where: { id } });
        if (!freshUnit) {
          throw new AppError('NOT_FOUND', '暂存上传单元不存在');
        }
        const now = new Date();
        assertStagingUnitReady(freshUnit, body.version, now);

        const work = await tx.work.findFirst({
          where: { id: body.workId, deleted_at: null },
          select: {
            id: true,
            content_type: true,
            status: true,
            last_chapter_published_at: true,
          },
        });
        if (!work) {
          throw new AppError('NOT_FOUND', '目标作品不存在');
        }
        if (work.content_type !== freshUnit.content_type) {
          throw new AppError('BAD_REQUEST', '暂存单元与目标作品内容类型不匹配');
        }

        const resolvedTitle = body.title ?? freshUnit.title;
        const effectiveTargetChapterId =
          body.targetChapterId !== undefined
            ? body.targetChapterId
            : freshUnit.work_id === body.workId
              ? freshUnit.target_chapter_id
              : null;

        let target: Pick<Chapter, 'id' | 'title' | 'product_id' | 'published_at'> | null = null;
        if (effectiveTargetChapterId !== null) {
          await this.chaptersService.lockInTx(tx, effectiveTargetChapterId, work.id);
          target = await tx.chapter.findFirst({
            where: { id: effectiveTargetChapterId, work_id: work.id, deleted_at: null },
            select: { id: true, title: true, product_id: true, published_at: true },
          });
          if (!target) {
            throw new AppError('NOT_FOUND', '替换的目标章节不存在');
          }
          if (
            freshUnit.target_chapter_id === effectiveTargetChapterId &&
            target.product_id !== freshUnit.original_product_id
          ) {
            throw new AppError(
              'UPLOAD_STATE_CONFLICT',
              '目标章节内容已被其他操作更新，请刷新后重试',
            );
          }
        }

        if (target === null || target.title !== resolvedTitle) {
          const duplicateCount = await tx.chapter.count({
            where: {
              work_id: work.id,
              title: resolvedTitle,
              deleted_at: null,
              id: notFilter(target?.id),
            },
          });
          if (duplicateCount > 0) {
            throw new AppError('CHAPTER_TITLE_CONFLICT');
          }
        }

        await this.resourcesService.validateAndActivateProductCandidateInTx(
          prepared.candidateId,
          prepared.finalPrefix,
          prepared.plan.totalBytes,
          tx,
        );

        const nextChapterStatus = body.autoPublish ? PublishStatus.Published : undefined;
        const nextChapterPublishedAt = body.autoPublish ? (target?.published_at ?? now) : undefined;

        let chapter: Chapter;
        if (target) {
          chapter = await this.chaptersService.replaceUploadedContentInTx(
            target.id,
            {
              title: resolvedTitle,
              product_id: prepared.candidateId,
              uploader_id: freshUnit.uploader_id,
              page_count: prepared.plan.pageCount,
              word_count: prepared.resolvedWordCount,
              status: nextChapterStatus,
              published_at: nextChapterPublishedAt,
            },
            tx,
          );
          await this.resourcesService.releaseInTx([target.product_id], tx, now);
        } else {
          const maxSort = await tx.chapter.aggregate({
            where: { work_id: work.id, deleted_at: null },
            _max: { sort_order: true },
          });
          const nextSortOrder = (maxSort._max.sort_order ?? 0) + 1;
          chapter = await this.chaptersService.createUploadedInTx(
            {
              work_id: work.id,
              title: resolvedTitle,
              sort_order: nextSortOrder,
              product_id: prepared.candidateId,
              uploader_id: freshUnit.uploader_id,
              page_count: prepared.plan.pageCount,
              word_count: prepared.resolvedWordCount,
              status: nextChapterStatus,
              published_at: nextChapterPublishedAt,
            },
            tx,
          );
        }

        const sync = body.autoPublish
          ? await this.worksService.syncAfterChapterMutationInTx(work.id, tx, {
              publishWork: body.publishWork,
              now,
            })
          : {
              workAutoUnpublished: false,
              workStatus: work.status,
              lastChapterPublishedAt: work.last_chapter_published_at
                ? work.last_chapter_published_at.toISOString()
                : null,
            };

        await tx.stagingUnit.update({
          where: { id },
          data: {
            status: StagingUnitStatus.Promoted,
            work_id: work.id,
            title: resolvedTitle,
            target_chapter_id: effectiveTargetChapterId,
            promoted_chapter_id: chapter.id,
            page_count: prepared.plan.pageCount,
            word_count: prepared.resolvedWordCount,
            version: { increment: 1 },
            expires_at: now,
          },
        });

        return {
          unitId: freshUnit.id,
          chapterId: chapter.id,
          workId: work.id,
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
}
