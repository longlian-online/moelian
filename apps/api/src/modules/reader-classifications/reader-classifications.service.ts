import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import type { AdminWorkReaderClassificationSummaryOutput } from '@moelian/contracts/admin';
import { resolveReaderClassificationScene, sceneRequiresEnding } from '@moelian/contracts/common';
import type {
  PublicReaderClassificationSubmitBody,
  PublicReaderClassificationSubmitOutput,
} from '@moelian/contracts/public';
import type { DbClient, Models, Shape } from '@moelian/db';
import {
  and,
  isUniqueConstraintError,
  notDeleted,
  PublishStatus,
  ReaderClassificationScene,
  TagKind,
} from '@moelian/db';

import { ReaderClassificationsMapper } from './reader-classifications.mapper.ts';

type StoredClassificationSubmission = Shape<
  Models.public_ReaderClassificationSubmission,
  {
    '+': 'work_id' | 'chapter_id' | 'scene' | 'ending_tag_id';
    tags: { '+': 'tag_id' };
  }
>;

const sameSortedNumbers = (left: Array<number>, right: Array<number>): boolean => {
  if (left.length !== right.length) return false;
  const sortedLeft = left.toSorted((a, b) => a - b);
  const sortedRight = right.toSorted((a, b) => a - b);
  return sortedLeft.every((value, index) => value === sortedRight[index]);
};

const matchesExistingSubmission = (
  existing: StoredClassificationSubmission,
  input: PublicReaderClassificationSubmitBody,
): boolean =>
  existing.work_id === input.workId &&
  existing.chapter_id === input.chapterId &&
  existing.ending_tag_id === input.endingTagId &&
  sameSortedNumbers(
    existing.tags.map((item) => item.tag_id),
    input.genreTagIds,
  );

const resolveDuplicateRequest = (
  existing: StoredClassificationSubmission,
  input: PublicReaderClassificationSubmitBody,
): PublicReaderClassificationSubmitOutput => {
  if (!matchesExistingSubmission(existing, input)) {
    throw new AppError('REQUEST_ID_CONFLICT');
  }
  return { scene: existing.scene };
};

@Injectable()
export class ReaderClassificationsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: ReaderClassificationsMapper,
    private readonly chaptersService: ChaptersService,
    private readonly tagsService: TagsService,
  ) {}

  async submit(
    input: PublicReaderClassificationSubmitBody,
  ): Promise<PublicReaderClassificationSubmitOutput> {
    // 已成功的幂等重试优先返回原结果，避免作品后续完结或增章导致重试失败。
    const existingBeforeWrite = await this.findSubmissionByRequestId(input.requestId);
    if (existingBeforeWrite) {
      return resolveDuplicateRequest(existingBeforeWrite, input);
    }

    const work = await this.db.orm.public.Work.where({
      id: input.workId,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .select('id', 'serial_status')
      .first();
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在或未发布');
    }

    const readableChapters = await this.chaptersService.listReadableIdsForWork(work.id);
    const scene = resolveReaderClassificationScene(
      readableChapters,
      input.chapterId,
      work.serial_status,
    );
    if (!scene) {
      throw new AppError('BAD_REQUEST', '当前章节不支持提交读者分类');
    }

    const requiresEnding = sceneRequiresEnding(scene);
    if (requiresEnding && input.endingTagId === null) {
      if (await this.tagsService.hasCompleteActiveEndingTags()) {
        throw new AppError('BAD_REQUEST', '已完结作品末章必须选择结局');
      }
    }
    if (!requiresEnding && input.endingTagId !== null) {
      throw new AppError('BAD_REQUEST', '当前章节不支持提交结局');
    }

    const requestedTagIds = [
      ...input.genreTagIds,
      ...(input.endingTagId !== null ? [input.endingTagId] : []),
    ];
    const activeTags = await this.tagsService.findActiveTagsByIds([...new Set(requestedTagIds)]);
    const tagMap = new Map(activeTags.map((tag) => [tag.id, tag]));

    for (const genreTagId of input.genreTagIds) {
      const tag = tagMap.get(genreTagId);
      if (!tag || tag.kind !== TagKind.Genre) {
        throw new AppError('CLASSIFICATION_TAG_STALE');
      }
    }

    if (input.endingTagId !== null) {
      const endingTag = tagMap.get(input.endingTagId);
      if (!endingTag || endingTag.kind !== TagKind.Ending) {
        throw new AppError('CLASSIFICATION_TAG_STALE');
      }
    }

    try {
      const created = await this.db.orm.public.ReaderClassificationSubmission.select(
        'scene',
      ).create({
        work_id: work.id,
        chapter_id: input.chapterId,
        scene,
        ending_tag_id: input.endingTagId,
        request_id: input.requestId,
        ...(input.genreTagIds.length > 0
          ? { tags: (tags) => tags.create(input.genreTagIds.map((tagId) => ({ tag_id: tagId }))) }
          : {}),
      });
      return { scene: created.scene };
    } catch (error: unknown) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
    }

    const existingAfterConflict = await this.findSubmissionByRequestId(input.requestId);
    if (!existingAfterConflict) {
      throw new AppError('REQUEST_ID_CONFLICT');
    }
    return resolveDuplicateRequest(existingAfterConflict, input);
  }

  async getWorkSummary(workId: number): Promise<AdminWorkReaderClassificationSummaryOutput> {
    const work = await this.db.orm.public.Work.where({ id: workId })
      .with(notDeleted)
      .select('id', 'title', 'serial_status')
      .include('workTags', (wt) =>
        wt
          .where((row) => row.tag.some({ deleted_at: null }))
          .select('tag_id')
          .include('tag', (tag) => tag.select('id', 'name', 'kind'))
          .orderBy((row) => row.tag_id.asc()),
      )
      .first();
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在');
    }

    const tagCols = this.db.sql.public.Tag.columns;
    const subCols = this.db.sql.public.ReaderClassificationSubmission.columns;
    const genrePlan = this.db.raw.sql`
      SELECT
        t."id" AS tag_id,
        t."name" AS name,
        t."deleted_at" AS deleted_at,
        s."scene" AS scene,
        COUNT(*)::int AS count
      FROM "ReaderClassificationSubmissionTag" st
      JOIN "ReaderClassificationSubmission" s ON s."id" = st."submission_id"
      JOIN "Tag" t ON t."id" = st."tag_id"
      WHERE s."work_id" = ${workId}
      GROUP BY t."id", t."name", t."deleted_at", s."scene"
    `
      .returnsRow({
        tag_id: tagCols.id,
        name: tagCols.name,
        deleted_at: tagCols.deleted_at,
        scene: subCols.scene,
        count: 'pg/int4@1',
      })
      .build();

    const [sceneGroups, endingGroups, genreRows] = await Promise.all([
      this.db.orm.public.ReaderClassificationSubmission.where({ work_id: workId })
        .groupBy('scene')
        .aggregate((agg) => ({ count: agg.count() })),
      this.db.orm.public.ReaderClassificationSubmission.where((s) =>
        and(
          s.work_id.eq(workId),
          s.scene.eq(ReaderClassificationScene.CompletedLastChapter),
          s.ending_tag_id.isNotNull(),
        ),
      )
        .groupBy('ending_tag_id')
        .aggregate((agg) => ({ count: agg.count() })),
      this.db.query(genrePlan),
    ]);

    const endingTagGroups = endingGroups.flatMap((group) =>
      group.ending_tag_id !== null
        ? [{ endingTagId: group.ending_tag_id, count: group.count }]
        : [],
    );
    const endingTags = await this.tagsService.listEndingTagsForSummary(
      endingTagGroups.map((group) => group.endingTagId),
    );

    return this.mapper.toAdminSummaryOutput(
      { work, sceneGroups, endingTagGroups, genreRows },
      endingTags,
    );
  }

  private async findSubmissionByRequestId(
    requestId: string,
  ): Promise<StoredClassificationSubmission | null> {
    return this.db.orm.public.ReaderClassificationSubmission.where({
      request_id: requestId,
    })
      .select('work_id', 'chapter_id', 'scene', 'ending_tag_id')
      .include('tags', (tags) => tags.select('tag_id'))
      .first();
  }
}
