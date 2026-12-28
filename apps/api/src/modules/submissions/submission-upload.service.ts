import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ChapterUploadService } from '#modules/chapters/chapter-upload.service.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorkSubmissionService } from '#modules/works/work-submission.service.ts';
import type {
  AdminChapterUploadInitBody,
  AdminChapterUploadPresignBody,
} from '@moelian/contracts/admin';
import type {
  SubmissionCoverUploadBody,
  SubmissionUploadCommitBodySchema,
} from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';
import { ContentType, isUniqueConstraintError, ResourceType } from '@moelian/db';

import { SubmissionMediaService } from './submission-media.service.ts';
import {
  assertSubmission,
  assertValidUserId,
  editableWorkWhere,
  lockSubmitter,
} from './submissions.helper.ts';

type SubmissionUploadCommitBody = z.infer<typeof SubmissionUploadCommitBodySchema>;

@Injectable()
export class SubmissionUploadService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly media: SubmissionMediaService,
    private readonly entries: WorkSubmissionService,
    private readonly resources: ResourcesService,
    private readonly chapters: ChaptersService,
    private readonly chapterUploads: ChapterUploadService,
  ) {}

  async createCoverUpload(userId: number, workId: number, body: SubmissionCoverUploadBody) {
    await this.requireEditableWork(userId, workId);
    return this.resources.create(
      { type: ResourceType.Cover, ext: body.ext, size: body.size },
      userId,
    );
  }

  async bindCover(userId: number, workId: number, resourceId: number) {
    const coverId = await this.media.stageCover(userId, resourceId);
    await this.db.$transaction(async (tx) => {
      await lockSubmitter(tx, userId);
      const work = await this.entries.lockEditableInTx(tx, userId, workId);
      await this.resources.activateInTx(coverId, ResourceType.Cover, tx);
      await this.entries.bindCoverInTx(tx, work, coverId);
    });
    return { id: workId };
  }

  async initUpload(userId: number, workId: number, body: AdminChapterUploadInitBody) {
    await this.requireEditableWork(userId, workId);
    return this.chapterUploads.initUpload(workId, body, { allowSubmission: true });
  }

  async presignUpload(
    userId: number,
    workId: number,
    resourceId: number,
    body: AdminChapterUploadPresignBody,
  ) {
    await this.requireEditableWork(userId, workId);
    return this.chapterUploads.presignUpload(workId, resourceId, body, { allowSubmission: true });
  }

  async commitUpload(
    userId: number,
    workId: number,
    resourceId: number,
    body: SubmissionUploadCommitBody,
  ) {
    const work = await this.requireEditableWork(userId, workId);
    const { prepared, prefix, verification } = await this.media.prepareChapter(
      work,
      resourceId,
      body.files,
    );
    try {
      return await this.db.$transaction(async (tx) => {
        await lockSubmitter(tx, userId);
        const fresh = await this.entries.lockEditableInTx(tx, userId, workId);
        assertSubmission(fresh.content_type === work.content_type, '作品类型已变更，请重新上传');
        const target =
          body.targetChapterId === undefined
            ? null
            : await this.chapters.lockUploadTargetInTx(
                tx,
                workId,
                body.targetChapterId,
                body.originalProductId ?? null,
              );
        await this.resources.validateAndActivateProductCandidateInTx(
          resourceId,
          prefix,
          prepared.totalBytes,
          tx,
          {
            mangaPagesMeta:
              work.content_type === ContentType.Manga
                ? this.chapters.mangaPagesMetaFromUploads(prepared.files)
                : undefined,
          },
        );

        const chapter = await this.chapters.saveSubmissionInTx(tx, workId, target, {
          title: body.title,
          product_id: resourceId,
          page_count: verification.pageCount,
          word_count: verification.wordCount,
        });
        return {
          chapterId: chapter.id,
          workId,
          title: chapter.title,
          pageCount: chapter.page_count,
          wordCount: chapter.word_count,
          published: false,
          workPublished: false,
        };
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('CHAPTER_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  private async requireEditableWork(userId: number, workId: number) {
    assertValidUserId(userId);
    const work = await this.db.work.findFirst({
      where: {
        id: workId,
        ...editableWorkWhere(userId),
        review_state: 'Editing',
        submitter: { can_submit: true, status: 'Active', deleted_at: null },
      },
      select: {
        id: true,
        content_type: true,
      },
    });
    assertSubmission(work, '无权上传或作品已送审');
    return work;
  }
}
